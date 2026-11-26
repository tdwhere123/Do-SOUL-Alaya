import {
  GroundedDifferenceEdgeSchema,
  GroundedEqualityEdgeSchema,
  canonicalJson,
  compareUtcInstants,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GroundedObservationInput,
  type GuardConstraint,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type ObservationAdmissionResult,
  type PhysicalByteInterval,
  type PremiseGuardExpr,
  type ScopeCertificate,
  type ScopeExtractionReceipt,
  type ScopeInventoryPin,
  type SourceExposureDescriptor,
  type TaskContract
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { admitGroundedObservations, verifyCatalogBoundToExposure, type ObservationAdmissionOptions } from "./span-catalog.js";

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

export type ScopeValidation = Readonly<{
  scope_status: "open" | "exhausted_under_contract";
  assumptions: readonly string[];
  is_prior_uniqueness: boolean;
  overwrite_window_closed: boolean;
}>;

/** Computes canonical SHA-256 manifest_digest over sorted ScopeInventoryPins. */
export function computeInventoryManifestDigest(pins: readonly ScopeInventoryPin[]): string {
  const normalized = [...pins].sort((a, b) =>
    `${a.workspace_id}\0${a.root_id}\0${a.source_version}\0${a.content_digest}`.localeCompare(
      `${b.workspace_id}\0${b.root_id}\0${b.source_version}\0${b.content_digest}`
    )
  );
  return fieldContractSha256(canonicalJson(normalized));
}

/** Computes canonical SHA-256 observed_coverage_digest over normalized ScopeExtractionReceipts. */
export function computeExtractionCoverageDigest(receipts: readonly ScopeExtractionReceipt[]): string {
  const normalized = receipts
    .map((r) => ({
      workspace_id: r.workspace_id,
      root_id: r.root_id,
      source_version: r.source_version,
      content_digest: r.content_digest,
      covered_intervals: [...r.covered_intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]),
      observation_ids: [...r.observation_ids].sort()
    }))
    .sort((a, b) =>
      `${a.workspace_id}\0${a.root_id}\0${a.source_version}\0${a.content_digest}`.localeCompare(
        `${b.workspace_id}\0${b.root_id}\0${b.source_version}\0${b.content_digest}`
      )
    );
  return fieldContractSha256(canonicalJson(normalized));
}

/** Admits a GroundedEqualityEdge after verifying every supporting span against verified HostSpanCatalogs. */
export function admitGroundedEqualityEdge(
  input: GroundedEqualityEdgeInput,
  observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[]
): GroundedEqualityEdge {
  const supportingSpans = resolveVerifiedEdgeSpans(input, observations, catalogs);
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

/** Admits a GroundedDifferenceEdge after verifying every supporting span against verified HostSpanCatalogs. */
export function admitGroundedDifferenceEdge(
  input: GroundedDifferenceEdgeInput,
  observations: readonly GroundedObservation[],
  catalogs: readonly HostSpanCatalog[]
): GroundedDifferenceEdge {
  const supportingSpans = resolveVerifiedEdgeSpans(input, observations, catalogs);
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

/** Mode 1: Accumulates disjoint or consistent slices of the exact same (workspace_id, root_id, source_version, content_digest) pin. */
export function admitSamePinSlice(
  state: ObservationEvidenceSet,
  catalogInput: HostSpanCatalog,
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions
): ObservationEvidenceSet & Readonly<{ committed: boolean; results: readonly ObservationAdmissionResult[] }> {
  const { exposure: exp, ...batch } = (() => {
    const res = admitGroundedObservations(catalogInput, candidates, options);
    return { exposure: res.catalog.exposure, ...res };
  })();
  const sameRoot = state.observations.filter((o) => o.workspace_id === exp.workspace_id && o.root_id === exp.root_id);
  for (const existing of sameRoot) {
    if (existing.source_version !== exp.source_version || existing.content_digest !== exp.content_digest) {
      throw new CoreError("CONFLICT", `same-pin slice mismatch for ${exp.root_id}: expected ${existing.source_version}, got ${exp.source_version}`);
    }
    const overlapStart = Math.max(existing.mention_span.abs_start, exp.start_byte);
    const overlapEnd = Math.min(existing.mention_span.abs_end, exp.end_byte);
    if (overlapEnd > overlapStart) {
      const existingBytes = Buffer.from(existing.verbatim_text, "utf8").subarray(overlapStart - existing.mention_span.abs_start, overlapEnd - existing.mention_span.abs_start);
      const expBytes = Buffer.from(exp.text, "utf8").subarray(overlapStart - exp.start_byte, overlapEnd - exp.start_byte);
      if (!existingBytes.equals(expBytes)) throw new CoreError("CONFLICT", `overlapping byte mismatch on same-pin slice for ${exp.root_id}`);
    }
  }
  if (batch.results.some((r) => r.status === "rejected")) return { ...state, committed: false, results: batch.results };
  assertUniqueObservationIds(state.observations, batch.admitted);
  return { committed: true, results: batch.results, observations: [...state.observations, ...batch.admitted], equality_edges: state.equality_edges, difference_edges: state.difference_edges };
}

/** Mode 2: Replaces one byte slice [start_byte, end_byte) within the same pin and withdraws only dependent observations/edges. */
export function replacePinSlice(
  state: ObservationEvidenceSet,
  catalogInput: HostSpanCatalog,
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions
): ObservationEvidenceSet & Readonly<{ committed: boolean; results: readonly ObservationAdmissionResult[] }> {
  const batch = admitGroundedObservations(catalogInput, candidates, options);
  const exp = batch.catalog.exposure;
  for (const existing of state.observations) {
    if (existing.workspace_id === exp.workspace_id && existing.root_id === exp.root_id &&
      (existing.source_version !== exp.source_version || existing.content_digest !== exp.content_digest)) {
      throw new CoreError("CONFLICT", `replacePinSlice requires matching pin (${existing.source_version}), got ${exp.source_version}`);
    }
  }
  if (batch.results.some((r) => r.status === "rejected")) return { ...state, committed: false, results: batch.results };
  const obsById = new Map(state.observations.map((o) => [o.observation_id, o]));
  const inReplacedSlice = (s: IssuedSpanEntry): boolean =>
    s.root_id === exp.root_id && s.source_version === exp.source_version && s.content_digest === exp.content_digest &&
    (s.workspace_id === undefined || s.workspace_id === exp.workspace_id) && Math.max(s.abs_start, exp.start_byte) < Math.min(s.abs_end, exp.end_byte);
  const removedObsIds = new Set(
    state.observations
      .filter((o) => o.workspace_id === exp.workspace_id && (inReplacedSlice(o.mention_span) || o.supporting_spans.some(inReplacedSlice) || (o.temporal_reading.kind === "interval" && inReplacedSlice(o.temporal_reading.time_span))))
      .map((o) => o.observation_id)
  );
  const survivingObs = state.observations.filter((o) => !removedObsIds.has(o.observation_id));
  assertUniqueObservationIds(survivingObs, batch.admitted);
  const keepEdge = (edge: GroundedEqualityEdge | GroundedDifferenceEdge): boolean =>
    !removedObsIds.has(edge.left_observation_id) && !removedObsIds.has(edge.right_observation_id) &&
    !(edgeInWorkspace(obsById, edge, exp.workspace_id) && edge.supporting_spans.some(inReplacedSlice));
  return { committed: true, results: batch.results, observations: [...survivingObs, ...batch.admitted], equality_edges: state.equality_edges.filter(keepEdge), difference_edges: state.difference_edges.filter(keepEdge) };
}

/** Mode 3: Atomically verifies optional prior snapshot pin, retracts old root support, and commits new snapshot observations. */
export function replaceRootSnapshot(
  state: ObservationEvidenceSet,
  catalogInput: HostSpanCatalog,
  candidates: readonly GroundedObservationInput[],
  options?: ObservationAdmissionOptions & Readonly<{ expected_prior_pin?: Readonly<{ source_version: string; content_digest: string }> }>
): ObservationEvidenceSet & Readonly<{ committed: boolean; results: readonly ObservationAdmissionResult[] }> {
  const batch = admitGroundedObservations(catalogInput, candidates, options);
  const exp = batch.catalog.exposure;
  if (options?.expected_prior_pin !== undefined) {
    for (const o of state.observations.filter((x) => x.workspace_id === exp.workspace_id && x.root_id === exp.root_id)) {
      if (o.source_version !== options.expected_prior_pin.source_version || o.content_digest !== options.expected_prior_pin.content_digest) {
        throw new CoreError("CONFLICT", `expected_prior_pin mismatch for ${exp.root_id}`);
      }
    }
  }
  if (batch.results.some((r) => r.status === "rejected")) return { ...state, committed: false, results: batch.results };
  const retracted = retractRootObservations(state, exp.root_id, exp.workspace_id);
  assertUniqueObservationIds(retracted.observations, batch.admitted);
  return { committed: true, results: batch.results, observations: [...retracted.observations, ...batch.admitted], equality_edges: retracted.equality_edges, difference_edges: retracted.difference_edges };
}

/** DRed withdrawal: deletes a root's observations and any E/Delta edges depending on its observations or spans. */
export function retractRootObservations(
  state: ObservationEvidenceSet,
  rootId: string,
  workspaceId?: string
): ObservationEvidenceSet & Readonly<{ removed_observation_ids: readonly string[]; removed_edge_ids: readonly string[] }> {
  const obsById = new Map(state.observations.map((o) => [o.observation_id, o]));
  const matchesRoot = (o: GroundedObservation): boolean =>
    o.root_id === rootId && (workspaceId === undefined || o.workspace_id === workspaceId);
  const removedObsIds = new Set(state.observations.filter(matchesRoot).map((o) => o.observation_id));
  const observations = state.observations.filter((o) => !removedObsIds.has(o.observation_id));
  const removedEdgeIds: string[] = [];
  const keepEdge = (edge: GroundedEqualityEdge | GroundedDifferenceEdge): boolean => {
    const invalidated =
      removedObsIds.has(edge.left_observation_id) ||
      removedObsIds.has(edge.right_observation_id) ||
      (edgeInWorkspace(obsById, edge, workspaceId) &&
        edge.supporting_spans.some((s) => s.root_id === rootId && (workspaceId === undefined || s.workspace_id === undefined || s.workspace_id === workspaceId)));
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

/** Validates ScopeCertificate digests, inventory pins, extraction receipts, byte coverage, and overwrite proofs. */
export function validateScopeCertificate(
  contract: TaskContract,
  scopeCert: ScopeCertificate,
  observations: readonly GroundedObservation[],
  edges: readonly (GroundedEqualityEdge | GroundedDifferenceEdge)[],
  guardConstraints: readonly GuardConstraint[],
  flags: Readonly<{
    unreadSpanCount: number; unopenedClueCount: number; hasUncovered: boolean;
    maxQualifyingTimestamp?: string; deliveredIntervals?: readonly PhysicalByteInterval[];
    exposures?: readonly SourceExposureDescriptor[];
  }>
): ScopeValidation {
  if (scopeCert.status === "open") {
    return {
      scope_status: "open",
      assumptions: scopeCert.reason === undefined ? [] : [`scope_open_reason:${scopeCert.reason}`],
      is_prior_uniqueness: false,
      overwrite_window_closed: false
    };
  }
  const invalidations: string[] = [];
  const assumptions: string[] = [`closure_basis:${scopeCert.closure_basis}`];
  if (scopeCert.conditional_on_extraction) assumptions.push("conditional_on_extraction:true");
  if (scopeCert.domain_id !== contract.declared_scope.domain_id) invalidations.push("scope_invalidated:domain_mismatch");
  if (scopeCert.task_revision !== contract.task_revision) invalidations.push("scope_invalidated:task_revision_mismatch");
  if (scopeCert.manifest_digest !== computeInventoryManifestDigest(scopeCert.inventory_pins)) {
    invalidations.push("scope_invalidated:manifest_digest_mismatch");
  }
  if (scopeCert.observed_coverage_digest !== computeExtractionCoverageDigest(scopeCert.extraction_receipts)) {
    invalidations.push("scope_invalidated:coverage_digest_mismatch");
  }

  checkPinsAndReceipts(contract, scopeCert, observations, edges, guardConstraints, invalidations, flags.deliveredIntervals, flags.exposures);
  if (flags.unreadSpanCount > 0) invalidations.push("scope_invalidated:unread_spans_present");
  if (flags.unopenedClueCount > 0) invalidations.push("scope_invalidated:unopened_clues_present");
  if (flags.hasUncovered) invalidations.push("scope_invalidated:uncovered_observations");

  const uniqueInvalidations = [...new Set(invalidations)];
  const exhausted = uniqueInvalidations.length === 0;
  const overwriteProof = scopeCert.overwrite_window_closed;
  const overwriteValid =
    exhausted &&
    overwriteProof !== undefined &&
    overwriteProof.task_revision === contract.task_revision &&
    (contract.objective.kind !== "latest" ||
      contract.objective.as_of_iso === undefined ||
      (compareUtcInstants(overwriteProof.checked_through_iso, contract.objective.as_of_iso) ?? -1) >= 0) &&
    (flags.maxQualifyingTimestamp === undefined ||
      (compareUtcInstants(overwriteProof.checked_through_iso, flags.maxQualifyingTimestamp) ?? -1) >= 0);

  return {
    scope_status: exhausted ? "exhausted_under_contract" : "open",
    assumptions: [...assumptions, ...uniqueInvalidations],
    is_prior_uniqueness: exhausted && scopeCert.closure_basis === "prior_uniqueness_invariant",
    overwrite_window_closed: overwriteValid
  };
}

function checkPinsAndReceipts(
  contract: TaskContract,
  scopeCert: Extract<ScopeCertificate, { status: "exhausted_under_contract" }>,
  observations: readonly GroundedObservation[],
  edges: readonly (GroundedEqualityEdge | GroundedDifferenceEdge)[],
  guardConstraints: readonly GuardConstraint[],
  invalidations: string[],
  deliveredIntervals?: readonly PhysicalByteInterval[],
  exposures?: readonly SourceExposureDescriptor[]
): void {
  const pinByRoot = new Map<string, ScopeInventoryPin>();
  for (const pin of scopeCert.inventory_pins) pinByRoot.set(`${pin.workspace_id}\0${pin.root_id}`, pin);

  for (const authPin of contract.declared_scope.authorized_inventory_pins ?? []) {
    const match = pinByRoot.get(`${authPin.workspace_id}\0${authPin.root_id}`);
    if (
      match === undefined || match.source_version !== authPin.source_version ||
      match.content_digest !== authPin.content_digest || match.byte_length !== authPin.byte_length
    ) {
      invalidations.push("scope_invalidated:authorized_root_missing_or_mismatched");
    }
  }
  for (const exp of exposures ?? []) {
    const match = pinByRoot.get(`${exp.workspace_id}\0${exp.root_id}`);
    if (match === undefined || match.source_version !== exp.source_version || match.content_digest !== exp.content_digest) {
      invalidations.push("scope_invalidated:exposure_root_missing");
    }
  }
  for (const obs of observations) {
    const pin = pinByRoot.get(`${obs.workspace_id}\0${obs.root_id}`);
    if (pin === undefined && scopeCert.closure_basis === "complete_authorized_inventory") invalidations.push("scope_invalidated:missing_inventory_pin");
    else if (pin !== undefined && (pin.source_version !== obs.source_version || pin.content_digest !== obs.content_digest)) {
      invalidations.push("scope_invalidated:snapshot_pin_mismatch");
    }
  }
  const allSpans = [...edges.flatMap((e) => e.supporting_spans), ...guardConstraints.flatMap((c) => (c.provenance.kind === "source_witness" ? c.provenance.supporting_spans : []))];
  for (const span of allSpans) {
    const matches = scopeCert.inventory_pins.filter((p) => p.root_id === span.root_id && (span.workspace_id === undefined || p.workspace_id === span.workspace_id));
    if (matches.some((p) => p.source_version !== span.source_version || p.content_digest !== span.content_digest)) {
      invalidations.push("scope_invalidated:snapshot_pin_mismatch");
    }
  }

  const activeObsIds = new Set(observations.map((o) => o.observation_id));
  const receiptObsIds = new Set<string>();
  for (const receipt of scopeCert.extraction_receipts) {
    for (const id of receipt.observation_ids) {
      receiptObsIds.add(id);
      if (!activeObsIds.has(id)) invalidations.push("scope_invalidated:extraction_receipt_observation_mismatch");
    }
  }
  if (observations.some((o) => !receiptObsIds.has(o.observation_id))) {
    invalidations.push("scope_invalidated:extraction_receipt_observation_mismatch");
  }

  if (scopeCert.closure_basis === "prior_uniqueness_invariant") {
    if (scopeCert.prior_uniqueness_invariant?.task_revision !== contract.task_revision) {
      invalidations.push("scope_invalidated:prior_uniqueness_revision_mismatch");
    }
    return;
  }
  checkCompleteInventoryPins(contract, scopeCert, observations, invalidations, deliveredIntervals);
}

function checkCompleteInventoryPins(
  contract: TaskContract,
  scopeCert: Extract<ScopeCertificate, { status: "exhausted_under_contract" }>,
  observations: readonly GroundedObservation[],
  invalidations: string[],
  deliveredIntervals?: readonly PhysicalByteInterval[]
): void {
  if (contract.declared_scope.scope_kind === "open_corpus") invalidations.push("scope_invalidated:open_corpus_inventory");
  for (const pin of scopeCert.inventory_pins) {
    const pinReceipts = scopeCert.extraction_receipts.filter(
      (r) => r.workspace_id === pin.workspace_id && r.root_id === pin.root_id &&
        r.source_version === pin.source_version && r.content_digest === pin.content_digest
    );
    if (!coversFullByteLength(pinReceipts.flatMap((r) => r.covered_intervals), pin.byte_length)) {
      invalidations.push("scope_invalidated:incomplete_coverage_intervals");
    }
    if (deliveredIntervals !== undefined && pin.byte_length > 0) {
      const delForPin = deliveredIntervals.filter(
        (iv) => (iv.workspace_id === undefined || iv.workspace_id === pin.workspace_id) &&
          iv.root_id === pin.root_id && iv.source_version === pin.source_version && iv.content_digest === pin.content_digest
      );
      if (!coversFullByteLength(delForPin.map((iv) => [iv.start_byte, iv.end_byte]), pin.byte_length)) {
        invalidations.push("scope_invalidated:undelivered_inventory_pin");
      }
    }
    const receiptIds = new Set(pinReceipts.flatMap((r) => r.observation_ids));
    const actualIds = new Set(
      observations.filter((o) => o.workspace_id === pin.workspace_id && o.root_id === pin.root_id && o.source_version === pin.source_version && o.content_digest === pin.content_digest).map((o) => o.observation_id)
    );
    if (receiptIds.size !== actualIds.size || [...actualIds].some((id) => !receiptIds.has(id))) {
      invalidations.push("scope_invalidated:extraction_receipt_observation_mismatch");
    }
  }
}

function coversFullByteLength(intervals: readonly (readonly [number, number])[], byteLength: number): boolean {
  if (byteLength === 0) return true;
  if (intervals.length === 0) return false;
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let coveredEnd = 0;
  for (const [start, end] of sorted) {
    if (start > coveredEnd) return false;
    if (end > coveredEnd) coveredEnd = end;
    if (coveredEnd >= byteLength) return true;
  }
  return coveredEnd >= byteLength;
}

function resolveVerifiedEdgeSpans(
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
  const verifiedByPin = new Map<string, HostSpanCatalog[]>();
  for (const cat of catalogs) {
    const v = verifyCatalogBoundToExposure(cat);
    const key = canonicalJson([v.exposure.workspace_id, v.exposure.root_id, v.exposure.source_version, v.exposure.content_digest]);
    const list = verifiedByPin.get(key) ?? [];
    list.push(v);
    verifiedByPin.set(key, list);
  }
  if (input.supporting_spans !== undefined && input.supporting_spans.length > 0) {
    return dedupeVerifiedSpans(input.supporting_spans.map((span) => verifySpanAgainstCatalogs(span, verifiedByPin, observations)));
  }
  if (input.supporting_span_ids === undefined || input.supporting_span_ids.length === 0) {
    return dedupeVerifiedSpans([verifySpanAgainstCatalogs(left.mention_span, verifiedByPin, observations), verifySpanAgainstCatalogs(right.mention_span, verifiedByPin, observations)]);
  }
  const endpointCatalogs = [left, right].flatMap((o) => verifiedByPin.get(canonicalJson([o.workspace_id, o.root_id, o.source_version, o.content_digest])) ?? []);
  const searchCatalogs = endpointCatalogs.length > 0 ? [...new Set(endpointCatalogs)] : [...verifiedByPin.values()].flat();
  const spansById = new Map<string, IssuedSpanEntry[]>();
  for (const cat of searchCatalogs) {
    for (const span of cat.spans) {
      const list = spansById.get(span.span_id) ?? [];
      list.push(span);
      spansById.set(span.span_id, list);
    }
  }
  return dedupeVerifiedSpans(input.supporting_span_ids.map((id) => {
    const matches = spansById.get(id) ?? [];
    if (matches.length === 0) throw new CoreError("NOT_FOUND", `supporting span_id ${id} not found in verified catalogs`);
    const distinct = new Set(matches.map((m) => canonicalJson([m.workspace_id, m.root_id, m.source_version, m.content_digest, m.abs_start, m.abs_end, m.text])));
    if (distinct.size > 1) throw new CoreError("VALIDATION", `ambiguous or conflicting supporting span_id ${id}; pass verified supporting_spans`);
    return matches[0]!;
  }));
}

function edgeInWorkspace(obsById: ReadonlyMap<string, GroundedObservation>, edge: GroundedEqualityEdge | GroundedDifferenceEdge, workspaceId?: string): boolean {
  if (workspaceId === undefined) return true;
  return obsById.get(edge.left_observation_id)?.workspace_id === workspaceId || obsById.get(edge.right_observation_id)?.workspace_id === workspaceId;
}

function dedupeVerifiedSpans(spans: readonly IssuedSpanEntry[]): readonly IssuedSpanEntry[] {
  const seen = new Set<string>();
  const out: IssuedSpanEntry[] = [];
  for (const span of spans) {
    const key = canonicalJson(span);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(span);
    }
  }
  return out;
}

function verifySpanAgainstCatalogs(
  span: IssuedSpanEntry,
  verifiedByPin: ReadonlyMap<string, readonly HostSpanCatalog[]>,
  observations: readonly GroundedObservation[]
): IssuedSpanEntry {
  const matchingObs = observations.find(
    (o) => (span.workspace_id === undefined || o.workspace_id === span.workspace_id) &&
      o.root_id === span.root_id && o.source_version === span.source_version && o.content_digest === span.content_digest
  );
  const candidates = matchingObs !== undefined
    ? (verifiedByPin.get(canonicalJson([matchingObs.workspace_id, span.root_id, span.source_version, span.content_digest])) ?? [])
    : [...verifiedByPin.values()].flat().filter(
        (c) => (span.workspace_id === undefined || c.exposure.workspace_id === span.workspace_id) &&
          c.exposure.root_id === span.root_id && c.exposure.source_version === span.source_version && c.exposure.content_digest === span.content_digest
      );
  for (const cat of candidates) {
    const found = cat.spans.find((s) => canonicalJson(s) === canonicalJson(span));
    if (found !== undefined) return found;
  }
  throw new CoreError("VALIDATION", `supporting span ${span.span_id} (${span.root_id}@${span.source_version}) is not verified in supplied HostSpanCatalogs`);
}

function assertUniqueObservationIds(existing: readonly GroundedObservation[], incoming: readonly GroundedObservation[]): void {
  const seen = new Set(existing.map((o) => o.observation_id));
  for (const obs of incoming) {
    if (seen.has(obs.observation_id)) throw new CoreError("CONFLICT", `duplicate observation_id ${obs.observation_id}`);
    seen.add(obs.observation_id);
  }
}
