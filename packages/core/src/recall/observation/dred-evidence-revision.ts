import {
  GroundedDifferenceEdgeSchema,
  GroundedEqualityEdgeSchema,
  canonicalJson,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type ObservationAdmissionResult,
  type PremiseGuardExpr
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { admitGroundedObservations, type ObservationAdmissionOptions } from "./span-catalog.js";

export type GroundedEdgeInputBase = Readonly<{
  edge_id: string;
  left_observation_id: string;
  right_observation_id: string;
  supporting_span_ids?: readonly string[];
  supporting_spans?: readonly IssuedSpanEntry[];
  guard?: PremiseGuardExpr;
  epistemic_status: "structural_exact" | "conditional_hypothesis";
}>;

export type GroundedEqualityEdgeInput = GroundedEdgeInputBase & Readonly<{ compatibility_keys?: readonly string[] }>;
export type GroundedDifferenceEdgeInput = GroundedEdgeInputBase & Readonly<{ reason?: string }>;

export type ObservationEvidenceSet = Readonly<{
  observations: readonly GroundedObservation[];
  equality_edges: readonly GroundedEqualityEdge[];
  difference_edges: readonly GroundedDifferenceEdge[];
}>;

/** Admits a GroundedEqualityEdge citing active observations and host-verified spans. */
export function admitGroundedEqualityEdge(
  input: GroundedEqualityEdgeInput,
  observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[] = []
): GroundedEqualityEdge {
  const supportingSpans = resolveEdgeSpans(input, observations, catalogs);
  return GroundedEqualityEdgeSchema.parse({
    edge_id: input.edge_id,
    left_observation_id: input.left_observation_id,
    right_observation_id: input.right_observation_id,
    supporting_spans: supportingSpans,
    ...(input.guard === undefined ? {} : { guard: input.guard }),
    epistemic_status: input.epistemic_status,
    ...(input.compatibility_keys === undefined ? {} : { compatibility_keys: input.compatibility_keys })
  });
}

/** Admits a GroundedDifferenceEdge citing active observations and host-verified spans. */
export function admitGroundedDifferenceEdge(
  input: GroundedDifferenceEdgeInput,
  observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[] = []
): GroundedDifferenceEdge {
  const supportingSpans = resolveEdgeSpans(input, observations, catalogs);
  return GroundedDifferenceEdgeSchema.parse({
    edge_id: input.edge_id,
    left_observation_id: input.left_observation_id,
    right_observation_id: input.right_observation_id,
    supporting_spans: supportingSpans,
    ...(input.guard === undefined ? {} : { guard: input.guard }),
    epistemic_status: input.epistemic_status,
    ...(input.reason === undefined ? {} : { reason: input.reason })
  });
}

/** DRed withdrawal: deletes a root's observations and any E/Delta edges depending on its observations or spans. */
export function retractRootObservations(
  state: ObservationEvidenceSet,
  rootId: string
): ObservationEvidenceSet & Readonly<{ removed_observation_ids: readonly string[]; removed_edge_ids: readonly string[] }> {
  const removedObsIds = new Set(state.observations.filter((o) => o.root_id === rootId).map((o) => o.observation_id));
  const observations = state.observations.filter((o) => o.root_id !== rootId);
  const removedEdgeIds: string[] = [];
  const keepEdge = (edge: GroundedEqualityEdge | GroundedDifferenceEdge): boolean => {
    const invalidated =
      removedObsIds.has(edge.left_observation_id) ||
      removedObsIds.has(edge.right_observation_id) ||
      edge.supporting_spans.some((s) => s.root_id === rootId);
    if (invalidated) removedEdgeIds.push(edge.edge_id);
    return !invalidated;
  };
  return {
    observations,
    equality_edges: state.equality_edges.filter(keepEdge),
    difference_edges: state.difference_edges.filter(keepEdge),
    removed_observation_ids: [...removedObsIds],
    removed_edge_ids: removedEdgeIds
  };
}

/** Atomic DRed replacement: stages new admissions first and preserves prior root state if any candidate fails. */
export function replaceRootObservations(
  state: ObservationEvidenceSet,
  catalog: HostSpanCatalog,
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions
): ObservationEvidenceSet & Readonly<{ committed: boolean; results: readonly ObservationAdmissionResult[] }> {
  const batch = admitGroundedObservations(catalog, candidates, options);
  if (batch.results.some((r) => r.status === "rejected")) {
    return { ...state, committed: false, results: batch.results };
  }
  const retracted = retractRootObservations(state, batch.catalog.exposure.root_id);
  const existingIds = new Set(retracted.observations.map((o) => o.observation_id));
  for (const obs of batch.admitted) {
    if (existingIds.has(obs.observation_id)) {
      throw new CoreError("CONFLICT", `duplicate observation_id ${obs.observation_id}`);
    }
    existingIds.add(obs.observation_id);
  }
  return {
    committed: true,
    results: batch.results,
    observations: [...retracted.observations, ...batch.admitted],
    equality_edges: retracted.equality_edges,
    difference_edges: retracted.difference_edges
  };
}

function resolveEdgeSpans(
  input: GroundedEdgeInputBase,
  observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[]
): readonly IssuedSpanEntry[] {
  if (input.left_observation_id === input.right_observation_id) {
    throw new CoreError("VALIDATION", `edge ${input.edge_id} cannot connect an observation to itself`);
  }
  const obsMap = new Map(observations.map((o) => [o.observation_id, o]));
  const left = obsMap.get(input.left_observation_id);
  const right = obsMap.get(input.right_observation_id);
  if (left === undefined || right === undefined) {
    throw new CoreError("NOT_FOUND", `edge endpoints (${input.left_observation_id}, ${input.right_observation_id}) must exist`);
  }
  if (input.supporting_spans !== undefined && input.supporting_spans.length > 0) return input.supporting_spans;
  if (input.supporting_span_ids === undefined || input.supporting_span_ids.length === 0) {
    return dedupeSpans([left.mention_span, right.mention_span]);
  }
  const endpointCatalogs = catalogs.filter(
    (c) =>
      (c.exposure.root_id === left.root_id && c.exposure.source_version === left.source_version && c.exposure.content_digest === left.content_digest) ||
      (c.exposure.root_id === right.root_id && c.exposure.source_version === right.source_version && c.exposure.content_digest === right.content_digest)
  );
  const spansById = new Map<string, IssuedSpanEntry[]>();
  for (const cat of endpointCatalogs.length > 0 ? endpointCatalogs : catalogs) {
    for (const span of cat.spans) {
      const list = spansById.get(span.span_id) ?? [];
      list.push(span);
      spansById.set(span.span_id, list);
    }
  }
  const resolved: IssuedSpanEntry[] = [];
  for (const id of input.supporting_span_ids) {
    const matches = spansById.get(id) ?? [];
    if (matches.length === 0) throw new CoreError("NOT_FOUND", `supporting span_id ${id} not found in catalogs`);
    const distinct = new Set(matches.map((m) => canonicalJson([m.root_id, m.abs_start, m.abs_end])));
    if (distinct.size > 1) {
      throw new CoreError("VALIDATION", `ambiguous bare supporting span_id ${id}; pass supporting_spans directly`);
    }
    resolved.push(matches[0]!);
  }
  return dedupeSpans(resolved);
}

function dedupeSpans(spans: readonly IssuedSpanEntry[]): readonly IssuedSpanEntry[] {
  const seen = new Set<string>();
  const out: IssuedSpanEntry[] = [];
  for (const span of spans) {
    const key = canonicalJson([span.root_id, span.source_version, span.content_digest, span.abs_start, span.abs_end]);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(span);
    }
  }
  return out;
}
