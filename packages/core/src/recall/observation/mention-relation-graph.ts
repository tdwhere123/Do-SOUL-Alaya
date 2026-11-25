import {
  MentionDifferenceEdgeSchema,
  MentionEqualityEdgeSchema,
  MentionEvaluationPolicySchema,
  type AdmittedMention,
  type ComponentTemporalPremise,
  type ComponentTemporalProvenance,
  type ContractedMentionComponent,
  type CountCertificationResult,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type MentionAdmissionResult,
  type MentionCandidateInput,
  type MentionDifferenceEdge,
  type MentionEqualityEdge,
  type MentionEvaluationPolicy,
  type MentionRealizationState,
  type PhysicalByteInterval,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { buildReducedAdjacency, computeChromaticLowerBound } from "./chromatic-bound.js";
import {
  isMentionPhysicallyCovered,
  isSpanPhysicallyCovered,
  mergeVersionedPhysicalIntervals
} from "./physical-interval-coverage.js";
import {
  admitGroundedMention,
  issueHostSpanCatalog,
  verifyCatalogBoundToExposure,
  type SpanCatalogOptions
} from "./span-catalog.js";

type ExposedSlice = Readonly<{
  start_byte: number;
  end_byte: number;
  catalog: HostSpanCatalog;
  mentions: readonly AdmittedMention[];
}>;

type ExposedRecordBundle = Readonly<{
  source_version: string;
  content_digest: string;
  slices: readonly ExposedSlice[];
}>;

export type MentionObservationStore = Readonly<{
  exposures: Map<string, ExposedRecordBundle>;
  mentionsById: Map<string, AdmittedMention>;
  equalityEdges: Map<string, MentionEqualityEdge>;
  differenceEdges: Map<string, MentionDifferenceEdge>;
}>;

/** Creates an empty truth-maintained mention observation store. */
export function createMentionObservationStore(): MentionObservationStore {
  return {
    exposures: new Map(),
    mentionsById: new Map(),
    equalityEdges: new Map(),
    differenceEdges: new Map()
  };
}

/** Registers an exposure slice (accumulating disjoint/open_at slices of the same version, or DRed-withdrawing on version/digest change). */
export function admitSourceExposureMentions(
  store: MentionObservationStore,
  exposureOrCatalog: SourceExposureDescriptor | HostSpanCatalog,
  candidates: readonly MentionCandidateInput[],
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): Readonly<{ catalog: HostSpanCatalog; admissions: readonly MentionAdmissionResult[] }> {
  const catalog = "exposure" in exposureOrCatalog
    ? verifyCatalogBoundToExposure(exposureOrCatalog)
    : issueHostSpanCatalog(exposureOrCatalog, options, meter);
  const exposure = catalog.exposure;
  const existing = store.exposures.get(exposure.root_id);
  const versionChanged = existing !== undefined &&
    (existing.source_version !== exposure.source_version || existing.content_digest !== exposure.content_digest);
  const withdrawnSlices = existing === undefined ? []
    : versionChanged ? existing.slices
      : existing.slices.filter((s) => s.start_byte === exposure.start_byte && s.end_byte === exposure.end_byte);
  const survivingSlices = existing === undefined || versionChanged ? []
    : existing.slices.filter((s) => !(s.start_byte === exposure.start_byte && s.end_byte === exposure.end_byte));
  const withdrawnIds = new Set(withdrawnSlices.flatMap((s) => s.mentions.map((m) => m.mention_id)));

  // Stage and validate all admissions before mutating any exposure, mention, or edge state.
  const stagedAdmitted: AdmittedMention[] = [];
  const admissions: MentionAdmissionResult[] = [];
  const seenIdsInBatch = new Set<string>();
  for (const candidate of candidates) {
    const result = admitGroundedMention(catalog, candidate, meter);
    admissions.push(result);
    if (result.status !== "admitted") continue;
    const mentionId = result.mention.mention_id;
    if (seenIdsInBatch.has(mentionId) || (store.mentionsById.has(mentionId) && !withdrawnIds.has(mentionId))) {
      throw new CoreError("CONFLICT", `duplicate mention_id ${mentionId}`);
    }
    seenIdsInBatch.add(mentionId);
    stagedAdmitted.push(result.mention);
  }

  if (versionChanged) withdrawSourceExposure(store, exposure.root_id);
  else for (const slice of withdrawnSlices) purgeSliceDependencies(store, slice);

  for (const mention of stagedAdmitted) store.mentionsById.set(mention.mention_id, mention);
  const nextSlice: ExposedSlice = {
    start_byte: exposure.start_byte,
    end_byte: exposure.end_byte,
    catalog,
    mentions: stagedAdmitted
  };
  store.exposures.set(exposure.root_id, {
    source_version: exposure.source_version,
    content_digest: exposure.content_digest,
    slices: [...survivingSlices, nextSlice]
  });
  return { catalog, admissions };
}

/** Adds a span-supported equality edge E (requiring active endpoints, valid spans, and compatibility keys). */
export function addMentionEqualityEdge(
  store: MentionObservationStore,
  edgeInput: MentionEqualityEdge
): MentionEqualityEdge {
  const edge = MentionEqualityEdgeSchema.parse(edgeInput);
  assertEndpointsAndSpans(store, edge.left_mention_id, edge.right_mention_id, edge.supporting_span_ids);
  const left = store.mentionsById.get(edge.left_mention_id)!;
  const right = store.mentionsById.get(edge.right_mention_id)!;
  if (left.root_id !== right.root_id && edge.compatibility_keys.length === 0) {
    throw new CoreError("VALIDATION", `cross-record equality edge ${edge.edge_id} requires compatibility_keys`);
  }
  store.equalityEdges.set(edge.edge_id, edge);
  return edge;
}

/** Adds a span-supported difference edge Delta between two admitted mentions. */
export function addMentionDifferenceEdge(
  store: MentionObservationStore,
  edgeInput: MentionDifferenceEdge
): MentionDifferenceEdge {
  const edge = MentionDifferenceEdgeSchema.parse(edgeInput);
  assertEndpointsAndSpans(store, edge.left_mention_id, edge.right_mention_id, edge.supporting_span_ids);
  store.differenceEdges.set(edge.edge_id, edge);
  return edge;
}

/** DRed withdrawal: deletes a source exposure, its mentions, and dependent E/Delta support while retaining other roots. */
export function withdrawSourceExposure(store: MentionObservationStore, rootId: string): Readonly<{
  removed_mention_ids: readonly string[];
  removed_equality_edge_ids: readonly string[];
  removed_difference_edge_ids: readonly string[];
}> {
  const bundle = store.exposures.get(rootId);
  if (bundle === undefined) {
    return { removed_mention_ids: [], removed_equality_edge_ids: [], removed_difference_edge_ids: [] };
  }
  const removedMentions: string[] = [];
  const removedEq: string[] = [];
  const removedDiff: string[] = [];
  for (const slice of bundle.slices) {
    const purged = purgeSliceDependencies(store, slice, bundle.slices);
    removedMentions.push(...purged.removedMentions);
    removedEq.push(...purged.removedEq);
    removedDiff.push(...purged.removedDiff);
  }
  store.exposures.delete(rootId);
  return {
    removed_mention_ids: removedMentions,
    removed_equality_edge_ids: [...new Set(removedEq)],
    removed_difference_edge_ids: [...new Set(removedDiff)]
  };
}

function purgeSliceDependencies(
  store: MentionObservationStore,
  targetSlice: ExposedSlice,
  allRemovedSlices?: readonly ExposedSlice[]
): Readonly<{ removedMentions: readonly string[]; removedEq: readonly string[]; removedDiff: readonly string[] }> {
  const rootId = targetSlice.catalog.exposure.root_id;
  const remainingSpansOnRoot = new Set<string>();
  if (allRemovedSlices === undefined) {
    for (const slice of store.exposures.get(rootId)?.slices ?? []) {
      if (slice === targetSlice) continue;
      for (const span of slice.catalog.spans) remainingSpansOnRoot.add(span.span_id);
    }
  }
  const removedSpans = new Set(
    targetSlice.catalog.spans.map((span) => span.span_id).filter((id) => !remainingSpansOnRoot.has(id))
  );
  const removedMentions = new Set(targetSlice.mentions.map((mention) => mention.mention_id));
  for (const mentionId of removedMentions) store.mentionsById.delete(mentionId);

  const removedEq: string[] = [];
  for (const [edgeId, edge] of store.equalityEdges) {
    if (
      removedMentions.has(edge.left_mention_id) ||
      removedMentions.has(edge.right_mention_id) ||
      edge.supporting_span_ids.some((spanId) => removedSpans.has(spanId))
    ) {
      store.equalityEdges.delete(edgeId);
      removedEq.push(edgeId);
    }
  }
  const removedDiff: string[] = [];
  for (const [edgeId, edge] of store.differenceEdges) {
    if (
      removedMentions.has(edge.left_mention_id) ||
      removedMentions.has(edge.right_mention_id) ||
      edge.supporting_span_ids.some((spanId) => removedSpans.has(spanId))
    ) {
      store.differenceEdges.delete(edgeId);
      removedDiff.push(edgeId);
    }
  }
  return { removedMentions: [...removedMentions], removedEq, removedDiff };
}

/** DRed replacement: strictly withdraws old root support before admitting the replacement exposure/mentions. */
export function replaceSourceExposure(
  store: MentionObservationStore,
  exposure: SourceExposureDescriptor,
  candidates: readonly MentionCandidateInput[],
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): Readonly<{ catalog: HostSpanCatalog; admissions: readonly MentionAdmissionResult[] }> {
  withdrawSourceExposure(store, exposure.root_id);
  return admitSourceExposureMentions(store, exposure, candidates, options, meter);
}

/** Collects all active catalog spans keyed by span_id across the observation store. */
export function collectActiveSpansById(store: MentionObservationStore): Map<string, IssuedSpanEntry> {
  const spans = new Map<string, IssuedSpanEntry>();
  for (const bundle of store.exposures.values()) {
    for (const slice of bundle.slices) {
      for (const span of slice.catalog.spans) spans.set(span.span_id, span);
    }
  }
  return spans;
}

/** Evaluates (M, E, Delta) over all active mentions or a physically covered subset, certifying [chi(G), m]. */
export function evaluateMentionRelationGraph(
  store: MentionObservationStore,
  policyInput: MentionEvaluationPolicy,
  options?: Readonly<{
    mention_ids?: ReadonlySet<string>;
    delivered_intervals?: readonly PhysicalByteInterval[];
    meter?: SourceSemanticResourceLedger;
  }>
): CountCertificationResult {
  const policy = MentionEvaluationPolicySchema.parse(policyInput);
  const meter = options?.meter;
  const activeSpansById = options?.delivered_intervals === undefined ? undefined : collectActiveSpansById(store);
  const mergedIntervals = options?.delivered_intervals === undefined
    ? undefined
    : mergeVersionedPhysicalIntervals(options.delivered_intervals);
  const candidateIds = options?.mention_ids === undefined
    ? [...store.mentionsById.keys()]
    : [...options.mention_ids].filter((id) => store.mentionsById.has(id));
  const activeIds = new Set(
    mergedIntervals === undefined
      ? candidateIds
      : candidateIds.filter((id) => isMentionPhysicallyCovered(store.mentionsById.get(id)!, activeSpansById!, mergedIntervals))
  );
  const mentions = [...activeIds].sort().map((id) => store.mentionsById.get(id)!);
  meter?.charge(mentions.length + 1, mentions.length * 128 + 64, "mention relation graph evaluation");
  if (mentions.length === 0) return emptyCertification([]);

  const edgeSupported = (edge: { left_mention_id: string; right_mention_id: string; supporting_span_ids: readonly string[] }) => {
    if (!activeIds.has(edge.left_mention_id) || !activeIds.has(edge.right_mention_id)) return false;
    if (mergedIntervals === undefined) return true;
    return edge.supporting_span_ids.every((spanId) => {
      const span = activeSpansById!.get(spanId);
      return span !== undefined && isSpanPhysicallyCovered(span, mergedIntervals);
    });
  };
  const componentGroups = partitionByEquality(mentions, [...store.equalityEdges.values()].filter(edgeSupported));
  const componentIndexByMention = new Map<string, number>();
  componentGroups.forEach((group, idx) => group.forEach((m) => componentIndexByMention.set(m.mention_id, idx)));

  const internalConflict = new Set<number>();
  const deltaPairs = new Set<string>();
  const conflictDetails: string[] = [];
  for (const diff of [...store.differenceEdges.values()].filter(edgeSupported)) {
    const leftComp = componentIndexByMention.get(diff.left_mention_id)!;
    const rightComp = componentIndexByMention.get(diff.right_mention_id)!;
    if (leftComp === rightComp) {
      internalConflict.add(leftComp);
      conflictDetails.push(`difference edge ${diff.edge_id} connects equated mentions ${diff.left_mention_id} and ${diff.right_mention_id}`);
    } else {
      deltaPairs.add(`${Math.min(leftComp, rightComp)}:${Math.max(leftComp, rightComp)}`);
    }
  }

  const components = componentGroups.map((group, idx) =>
    buildComponent(group, idx, internalConflict.has(idx), policy, conflictDetails)
  );
  if (conflictDetails.length > 0) {
    return { status: "conflict", min_distinct: 0, max_distinct: 0, bound_status: "exact_chromatic",
      qualifying_component_count: 0, components, conflict_details: conflictDetails };
  }
  const qualifyingIndices = components.map((c, idx) => (c.qualifies_for_task ? idx : -1)).filter((idx) => idx >= 0);
  if (qualifyingIndices.length === 0) return emptyCertification(components);

  const adjacency = buildReducedAdjacency(qualifyingIndices, deltaPairs);
  const { minDistinct, boundStatus } = computeChromaticLowerBound(adjacency, meter);
  const m = qualifyingIndices.length;
  return {
    status: "certified", ...(minDistinct === m ? { exact_count: m } : {}),
    min_distinct: minDistinct, max_distinct: m, bound_status: boundStatus,
    qualifying_component_count: m, components, conflict_details: []
  };
}

function emptyCertification(components: readonly ContractedMentionComponent[]): CountCertificationResult {
  return {
    status: "empty", exact_count: 0, min_distinct: 0, max_distinct: 0,
    bound_status: "exact_chromatic", qualifying_component_count: 0, components, conflict_details: []
  };
}

function assertEndpointsAndSpans(
  store: MentionObservationStore,
  leftId: string,
  rightId: string,
  supportingSpanIds: readonly string[]
): void {
  if (!store.mentionsById.has(leftId) || !store.mentionsById.has(rightId)) {
    throw new CoreError("NOT_FOUND", `edge endpoints (${leftId}, ${rightId}) must both be admitted mentions`);
  }
  const activeSpanIds = new Set<string>();
  for (const bundle of store.exposures.values()) {
    for (const slice of bundle.slices) {
      for (const span of slice.catalog.spans) activeSpanIds.add(span.span_id);
    }
  }
  for (const spanId of supportingSpanIds) {
    if (!activeSpanIds.has(spanId)) {
      throw new CoreError("NOT_FOUND", `supporting span_id ${spanId} is not in an active exposure catalog`);
    }
  }
}

function partitionByEquality(
  mentions: readonly AdmittedMention[],
  edges: readonly MentionEqualityEdge[]
): AdmittedMention[][] {
  const parent = new Map<string, string>(mentions.map((m) => [m.mention_id, m.mention_id]));
  const find = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    let node = id;
    while (node !== cur) {
      const next = parent.get(node)!;
      parent.set(node, cur);
      node = next;
    }
    return cur;
  };
  for (const edge of edges) {
    const a = find(edge.left_mention_id);
    const b = find(edge.right_mention_id);
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  const groups = new Map<string, AdmittedMention[]>();
  for (const mention of mentions) {
    const root = find(mention.mention_id);
    const bucket = groups.get(root) ?? [];
    bucket.push(mention);
    groups.set(root, bucket);
  }
  return [...groups.values()];
}

function buildComponent(
  group: readonly AdmittedMention[],
  index: number,
  hasInternalDiffConflict: boolean,
  policy: MentionEvaluationPolicy,
  conflictDetails: string[]
): ContractedMentionComponent {
  const mentionIds = group.map((m) => m.mention_id);
  const rootMap = new Map<string, { root_id: string; source_version: string; content_digest: string; label?: string }>();
  for (const mention of group) {
    rootMap.set(`${mention.root_id}:${mention.source_version}:${mention.content_digest}`, {
      root_id: mention.root_id,
      source_version: mention.source_version,
      content_digest: mention.content_digest,
      ...(mention.label === undefined ? {} : { label: mention.label })
    });
  }

  let sawMatchTrue = false;
  let sawMatchFalse = false;
  let sawUnattributed = false;
  for (const mention of group) {
    if (mention.holder_role.status === "unattributed") sawUnattributed = true;
    else if (mention.holder_role.target_matches_question_subject) sawMatchTrue = true;
    else sawMatchFalse = true;
  }
  const holderConflict = sawMatchTrue && sawMatchFalse;
  if (holderConflict) {
    conflictDetails.push(`holder attribution conflict in component ${mentionIds.join(",")}`);
  }
  const holderMatchesSubject = !sawMatchFalse && (policy.require_attributed_subject ? sawMatchTrue && !sawUnattributed : true);

  const temporal = deriveComponentTemporal(group, conflictDetails);
  const realizationStates = [...new Set(group.map((m) => m.realization_state))] as MentionRealizationState[];
  const allowedSet = new Set(policy.allowed_realization_states);
  const hasDisallowedPlan = !allowedSet.has("planned_or_hypothetical") && realizationStates.includes("planned_or_hypothetical");
  const realizationAllowed = !hasDisallowedPlan && realizationStates.some((state) => allowedSet.has(state));

  const hasQualifierConflict = holderConflict || temporal.status === "conflict";
  const temporalAllowed = policy.temporal_requirement === "any" || temporal.status === "within_window";
  const qualifiesForTask =
    !hasInternalDiffConflict &&
    !hasQualifierConflict &&
    holderMatchesSubject &&
    realizationAllowed &&
    temporalAllowed;

  return {
    component_id: `comp:${index}:${mentionIds[0]!}`,
    mention_ids: mentionIds,
    source_roots: [...rootMap.values()],
    holder_matches_subject: holderMatchesSubject,
    realization_states: realizationStates,
    temporal,
    qualifies_for_task: qualifiesForTask,
    has_internal_difference_conflict: hasInternalDiffConflict,
    has_qualifier_conflict: hasQualifierConflict
  };
}

function deriveComponentTemporal(
  group: readonly AdmittedMention[],
  conflictDetails: string[]
): ComponentTemporalProvenance {
  const within: ComponentTemporalPremise[] = [];
  const outside: ComponentTemporalPremise[] = [];
  const undated: ComponentTemporalPremise[] = [];
  for (const mention of group) {
    if (mention.temporal_qualification.status === "undated") {
      undated.push({
        root_id: mention.root_id,
        source_version: mention.source_version,
        content_digest: mention.content_digest,
        mention_id: mention.mention_id,
        span_id: mention.mention_span.span_id
      });
    } else if (mention.temporal_qualification.compatibility === "within_window") {
      within.push({
        root_id: mention.root_id,
        source_version: mention.source_version,
        content_digest: mention.content_digest,
        mention_id: mention.mention_id,
        span_id: mention.temporal_qualification.time_span_id
      });
    } else {
      outside.push({
        root_id: mention.root_id,
        source_version: mention.source_version,
        content_digest: mention.content_digest,
        mention_id: mention.mention_id,
        span_id: mention.temporal_qualification.time_span_id
      });
    }
  }
  if (within.length > 0 && outside.length > 0) {
    conflictDetails.push(`temporal qualification conflict across mentions ${group.map((m) => m.mention_id).join(",")}`);
    const allPremises = [...within, ...outside, ...undated];
    return {
      status: "conflict",
      derived_from_cross_record: new Set(allPremises.map((p) => p.root_id)).size > 1,
      premises: allPremises
    };
  }
  if (within.length > 0) {
    const withinRoots = new Set(within.map((p) => p.root_id));
    const derivedFromCrossRecord = undated.some((u) => !withinRoots.has(u.root_id));
    return { status: "within_window", derived_from_cross_record: derivedFromCrossRecord, premises: [...undated, ...within] };
  }
  if (outside.length > 0) {
    const outsideRoots = new Set(outside.map((p) => p.root_id));
    const derivedFromCrossRecord = undated.some((u) => !outsideRoots.has(u.root_id));
    return { status: "outside_window", derived_from_cross_record: derivedFromCrossRecord, premises: [...undated, ...outside] };
  }
  return { status: "undated", derived_from_cross_record: false, premises: undated };
}
