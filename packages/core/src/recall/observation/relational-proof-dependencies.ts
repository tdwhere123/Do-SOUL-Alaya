import {
  AlayaError, canonicalJson, type GroundedEqualityEdge, type GroundedObservation, type GuardConstraint,
  type ObservationIdentitySort, type PremiseGuardExpr, type RelationalJoinSummary, type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { areGuardsJointlySatisfiable, collectGuardVariables } from "./guard-model.js";
import { canCanonicalizeObservationKey } from "./observation-identity-quotient.js";
import { readJoinDomainValue } from "./premise-bindings.js";

type Alternative = NonNullable<RelationalJoinSummary["conditional_endpoint_alternatives"]>[number];
export type RelationalBindingAlias = Readonly<{ key: string; literal: string; canonical: string }>;
export type RelationalProofWitness = Readonly<{
  obs: GroundedObservation;
  aliases: readonly RelationalBindingAlias[];
  establishedGuards: readonly PremiseGuardExpr[];
}>;
export type RelationalProofDependencies = (
  witnesses: readonly RelationalProofWitness[], hypotheses: readonly PremiseGuardExpr[], meter: SourceSemanticResourceLedger
) => NonNullable<Alternative["proof_dependencies"]>;

type AliasEvidence = Readonly<{
  observations: readonly GroundedObservation[];
  equality: readonly GroundedEqualityEdge[];
  sortEquality: readonly GroundedEqualityEdge[];
  identitySort: ObservationIdentitySort | undefined;
}>;

export function attributeRelationalProof(
  aliasEvidence: AliasEvidence,
  constraints: readonly GuardConstraint[],
  receiptConstraints: readonly GuardConstraint[]
): RelationalProofDependencies {
  const aliasGraphs = new Map<string, ReturnType<typeof buildAliasGraph>>();
  let guardIndex: ReturnType<typeof indexGuardPremises> | undefined;
  return (witnesses, hypotheses, meter) => {
    meter.charge(witnesses.length, witnesses.length * 24, "relational proof witnesses");
    const observationIds = new Set<string>(), edgeIds = new Set<string>();
    const established = new Set<PremiseGuardExpr>();
    for (const { aliases, establishedGuards } of witnesses) {
      for (const guard of establishedGuards) established.add(guard);
      for (const { key, literal, canonical } of aliases) {
        meter.charge(1, 0, "relational proof binding");
        let graph = aliasGraphs.get(key);
        if (graph === undefined) {
          graph = buildAliasGraph(aliasEvidence, key, meter);
          aliasGraphs.set(key, graph);
        }
        for (const { node, edge } of graph(literal, canonical)) {
          meter.charge(1, 16, "relational alias dependency");
          if (node.observationId !== undefined) observationIds.add(node.observationId);
          if (edge === undefined) continue;
          edgeIds.add(edge.edge_id);
          if (edge.guard !== undefined) established.add(edge.guard);
        }
      }
    }
    for (const { obs } of witnesses) observationIds.delete(obs.observation_id);
    if (established.size > 0) guardIndex ??= indexGuardPremises(constraints, receiptConstraints, meter);
    return {
      observation_ids: [...observationIds].sort(), edge_ids: [...edgeIds].sort(),
      guard_condition_indices: established.size === 0 ? [] : guardIndex!(established, hypotheses)
    };
  };
}

type AliasNode = { observationId?: string; links: AliasStep[] };
type AliasStep = Readonly<{ node: AliasNode; edge?: GroundedEqualityEdge }>;
const compareIds = (a: string, b: string): number => a < b ? -1 : Number(a > b);

/** Explain a canonicalization Core already made using a shortest path through its
 * selected equality links and the literal values those observations actually bind.
 */
function buildAliasGraph(input: AliasEvidence, key: string, meter: SourceSemanticResourceLedger) {
  const { observations, equality, sortEquality, identitySort } = input;
  const size = observations.length + equality.length + sortEquality.length;
  meter.charge(size, size * 128, "relational alias graph");
  const byId = new Map<string, AliasNode>(), byValue = new Map<string, AliasNode>();
  const link = (left: AliasNode, right: AliasNode, edge?: GroundedEqualityEdge): void => {
    left.links.push({ node: right, ...(edge === undefined ? {} : { edge }) });
    right.links.push({ node: left, ...(edge === undefined ? {} : { edge }) });
  };
  const orderedObservations = [...observations].sort((a, b) => {
    meter.charge(1, 0, "relational alias graph order");
    return compareIds(a.observation_id, b.observation_id);
  });
  for (const obs of orderedObservations) {
    const node: AliasNode = { observationId: obs.observation_id, links: [] };
    byId.set(obs.observation_id, node);
    if (!canCanonicalizeObservationKey(obs, key, identitySort)) continue;
    const value = readJoinDomainValue(obs.bindings, key);
    if (value === undefined) continue;
    const valueNode = byValue.get(value) ?? { links: [] };
    link(valueNode, node);
    byValue.set(value, valueNode);
  }
  // An identity sort's generated star is one typed identity. Its arbitrary
  // representative need not be visible to match two other members of the star.
  const sortGroups = new Map<string, AliasNode>();
  for (const edge of sortEquality) {
    let identity = sortGroups.get(edge.left_observation_id);
    if (identity === undefined) {
      identity = { links: [] };
      sortGroups.set(edge.left_observation_id, identity);
      link(identity, byId.get(edge.left_observation_id)!);
    }
    link(identity, byId.get(edge.right_observation_id)!);
  }
  const orderedEdges = [...equality].sort((a, b) => {
    meter.charge(1, 0, "relational alias graph order");
    return Number(a.guard !== undefined) - Number(b.guard !== undefined) || compareIds(a.edge_id, b.edge_id);
  });
  for (const edge of orderedEdges) {
    const left = byId.get(edge.left_observation_id), right = byId.get(edge.right_observation_id);
    if (left !== undefined && right !== undefined) link(left, right, edge);
  }

  const searches = new Map<string, ReturnType<typeof createAliasSearch>>();
  return (literal: string, canonical: string): readonly AliasStep[] => {
    const origin = byValue.get(canonical), target = byValue.get(literal);
    if (origin === undefined || target === undefined) {
      throw new AlayaError("RELATIONAL_PROOF_INVARIANT", "Missing operands for a synthesized alias");
    }
    let search = searches.get(canonical);
    if (search === undefined) {
      search = createAliasSearch(origin, meter);
      searches.set(canonical, search);
    }
    return search(target);
  };
}

function createAliasSearch(start: AliasNode, meter: SourceSemanticResourceLedger) {
  meter.charge(1, 64, "relational alias search");
  const queue = [start];
  const towardCanonical = new Map<AliasNode, AliasStep>([[start, { node: start }]]);
  let cursor = 0;
  return (target: AliasNode): readonly AliasStep[] => {
    while (cursor < queue.length && !towardCanonical.has(target)) {
      const node = queue[cursor++]!;
      for (const hop of node.links) {
        meter.charge(1, 0, "relational alias path search");
        if (towardCanonical.has(hop.node)) continue;
        meter.charge(0, 32, "relational alias path search");
        towardCanonical.set(hop.node, hop.edge === undefined ? { node } : { node, edge: hop.edge });
        queue.push(hop.node);
      }
    }
    if (!towardCanonical.has(target)) throw new AlayaError("RELATIONAL_PROOF_INVARIANT", "Missing path for a synthesized alias");
    const path: AliasStep[] = [];
    for (let node = target; node !== start;) {
      const step = towardCanonical.get(node)!;
      meter.charge(1, 16, "relational alias path");
      path.push(step);
      node = step.node;
    }
    return path;
  };
}

function indexGuardPremises(
  constraints: readonly GuardConstraint[], receiptConstraints: readonly GuardConstraint[], meter: SourceSemanticResourceLedger
) {
  const size = constraints.length + receiptConstraints.length;
  meter.charge(size, 32 * size, "relational guard premises");
  const receiptIndex = new Map(receiptConstraints.map((constraint, index) => [constraint, index]));
  const entries = constraints.map((constraint) => {
    const sourceIndex = constraint.provenance.kind === "source_witness" ? receiptIndex.get(constraint) : undefined;
    if (constraint.provenance.kind === "source_witness" && sourceIndex === undefined) {
      throw new AlayaError("RELATIONAL_PROOF_INVARIANT", "Missing receipt reference for a source-backed guard");
    }
    return { expr: constraint.expr, variables: collectGuardVariables([constraint.expr], meter), sourceIndex };
  });
  const byVariable = new Map<string, number[]>();
  entries.forEach(({ variables }, index) => {
    for (const variable of variables) {
      meter.charge(1, 16, "relational guard premise index");
      const indices = byVariable.get(variable) ?? [];
      indices.push(index);
      byVariable.set(variable, indices);
    }
  });

  const proofs = new Map<string, readonly number[]>();
  return (required: ReadonlySet<PremiseGuardExpr>, hypotheses: readonly PremiseGuardExpr[]): readonly number[] => {
    const obligations = [...required];
    meter.charge(1, 32, "relational guard proof");
    const counterexample: PremiseGuardExpr = { op: "not", arg: { op: "and", args: obligations } };
    const probe = [...hypotheses, counterexample];
    meter.retain(probe, "relational guard proof key", "borrow");
    const key = canonicalJson(probe);
    const cached = proofs.get(key);
    if (cached !== undefined) return cached;
    const variables = new Set(collectGuardVariables(probe, meter));
    const connected = new Set<number>();
    for (const variable of variables) {
      for (const index of byVariable.get(variable) ?? []) {
        meter.charge(1, 0, "relational guard premise traversal");
        if (connected.has(index)) continue;
        meter.charge(1, 16, "relational guard premise traversal");
        connected.add(index);
        for (const next of entries[index]!.variables) variables.add(next);
      }
    }
    const priors: PremiseGuardExpr[] = [], sources: { expr: PremiseGuardExpr; index: number }[] = [];
    for (const index of connected) {
      const entry = entries[index]!;
      if (entry.sourceIndex === undefined) priors.push(entry.expr);
      else sources.push({ expr: entry.expr, index: entry.sourceIndex });
    }
    const indices = selectGuardWitnesses([...probe, ...priors], sources, meter);
    proofs.set(key, indices);
    return indices;
  };
}

/** The branch is a hypothesis. Only source premises needed to entail the
 * qualifications and edge activations that Core left implicit are dependencies.
 */
function selectGuardWitnesses(
  counterexample: readonly PremiseGuardExpr[],
  sources: { expr: PremiseGuardExpr; index: number }[],
  meter: SourceSemanticResourceLedger
): number[] {
  if (!areGuardsJointlySatisfiable(counterexample, undefined, meter)) return [];
  sources.sort((a, b) => a.index - b.index);
  const selected = new Set(sources);
  for (let i = sources.length - 1; i >= 0; i -= 1) {
    const source = sources[i]!;
    meter.charge(selected.size, 24 + 8 * (counterexample.length + selected.size), "relational guard support probe");
    selected.delete(source);
    const probe = [...counterexample, ...[...selected].map(({ expr }) => expr)];
    if (areGuardsJointlySatisfiable(probe, undefined, meter)) selected.add(source);
  }
  return [...selected].map(({ index }) => index).sort((a, b) => a - b);
}
