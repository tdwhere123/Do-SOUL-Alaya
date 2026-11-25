import {
  MentionDifferenceEdgeSchema,
  MentionEqualityEdgeSchema,
  MentionEvaluationPolicySchema,
  canonicalJson,
  type AdmittedMention,
  type ContractedMentionComponent,
  type CountCertificationResult,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type MentionAdmissionResult,
  type MentionCandidateInput,
  type MentionDifferenceEdge,
  type MentionEqualityEdge,
  type MentionEvaluationPolicy,
  type PhysicalByteInterval,
  type SourceExposureDescriptor,
  type SourceSemanticResourceLedger
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { buildReducedAdjacency, computeChromaticLowerBound } from "./chromatic-bound.js";
import { buildContractedComponent, partitionByEquality } from "./mention-component-contraction.js";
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
  exposure_ref: string;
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

export type StoredMentionEqualityEdge = MentionEqualityEdge & Readonly<{
  supporting_spans: readonly IssuedSpanEntry[];
}>;

export type StoredMentionDifferenceEdge = MentionDifferenceEdge & Readonly<{
  supporting_spans: readonly IssuedSpanEntry[];
}>;

export type MentionObservationStore = {
  readonly exposures: Map<string, ExposedRecordBundle>;
  readonly mentionsById: Map<string, AdmittedMention>;
  readonly equalityEdges: Map<string, StoredMentionEqualityEdge>;
  readonly differenceEdges: Map<string, StoredMentionDifferenceEdge>;
  nextExposureOrdinal: number;
  nextMentionOrdinal: number;
};

const QUALIFIED_SPAN_REF_RE = /^(E\d+):(.+)$/u;

/** Creates an empty truth-maintained mention observation store. */
export function createMentionObservationStore(): MentionObservationStore {
  return {
    exposures: new Map(),
    mentionsById: new Map(),
    equalityEdges: new Map(),
    differenceEdges: new Map(),
    nextExposureOrdinal: 1,
    nextMentionOrdinal: 1
  };
}

type StagedCandidateOutcome =
  | Readonly<{ status: "staged"; mention: AdmittedMention }>
  | (MentionAdmissionResult & { status: "rejected" });

type CommittedExposureAdmissionOutcome = Readonly<{
  committed: true;
  exposure_ref: string;
  catalog: HostSpanCatalog;
  admissions: readonly MentionAdmissionResult[];
  staged_candidates: readonly StagedCandidateOutcome[];
}>;

type InternalExposureAdmissionOutcome =
  | CommittedExposureAdmissionOutcome
  | Readonly<{
      committed: false;
      exposure_ref: string | null;
      catalog: HostSpanCatalog;
      admissions: readonly (MentionAdmissionResult & { status: "rejected" })[];
      staged_candidates: readonly StagedCandidateOutcome[];
    }>;

/** Registers an exposure slice (accumulating disjoint/open_at slices of the same version, or DRed-withdrawing on version/digest change). */
export function admitSourceExposureMentions(
  store: MentionObservationStore,
  exposureOrCatalog: SourceExposureDescriptor | HostSpanCatalog,
  candidates: readonly MentionCandidateInput[],
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): CommittedExposureAdmissionOutcome {
  return admitSourceExposureMentionsInternal(store, exposureOrCatalog, candidates, options, meter, false);
}

function admitSourceExposureMentionsInternal(
  store: MentionObservationStore,
  exposureOrCatalog: SourceExposureDescriptor | HostSpanCatalog,
  candidates: readonly MentionCandidateInput[],
  options: SpanCatalogOptions | undefined,
  meter: SourceSemanticResourceLedger | undefined,
  replaceRoot: false
): CommittedExposureAdmissionOutcome;
function admitSourceExposureMentionsInternal(
  store: MentionObservationStore,
  exposureOrCatalog: SourceExposureDescriptor | HostSpanCatalog,
  candidates: readonly MentionCandidateInput[],
  options: SpanCatalogOptions | undefined,
  meter: SourceSemanticResourceLedger | undefined,
  replaceRoot: true
): InternalExposureAdmissionOutcome;
function admitSourceExposureMentionsInternal(
  store: MentionObservationStore,
  exposureOrCatalog: SourceExposureDescriptor | HostSpanCatalog,
  candidates: readonly MentionCandidateInput[],
  options: SpanCatalogOptions | undefined,
  meter: SourceSemanticResourceLedger | undefined,
  replaceRoot: boolean
): InternalExposureAdmissionOutcome {
  const catalog = "exposure" in exposureOrCatalog
    ? verifyCatalogBoundToExposure(exposureOrCatalog)
    : issueHostSpanCatalog(exposureOrCatalog, options, meter);
  const exposure = catalog.exposure;
  const existing = store.exposures.get(exposure.root_id);
  const fullReplace = existing !== undefined &&
    (replaceRoot || existing.source_version !== exposure.source_version || existing.content_digest !== exposure.content_digest);
  const withdrawnSlices = existing === undefined ? []
    : fullReplace ? existing.slices
      : existing.slices.filter((s) => s.start_byte === exposure.start_byte && s.end_byte === exposure.end_byte);
  const survivingSlices = existing === undefined || fullReplace ? []
    : existing.slices.filter((s) => !(s.start_byte === exposure.start_byte && s.end_byte === exposure.end_byte));
  const withdrawnIds = new Set(withdrawnSlices.flatMap((s) => s.mentions.map((m) => m.mention_id)));

  // Stage and validate all candidates without allocating or binding an uncommitted exposure_ref.
  const stagedCandidates: StagedCandidateOutcome[] = [];
  const seenIdsInBatch = new Set<string>();
  let sawRejection = false;
  for (const candidate of candidates) {
    const result = admitGroundedMention(catalog, candidate, meter);
    if (result.status !== "admitted") {
      sawRejection = true;
      stagedCandidates.push(result);
      continue;
    }
    const mentionId = result.mention.mention_id;
    if (seenIdsInBatch.has(mentionId) || (store.mentionsById.has(mentionId) && !withdrawnIds.has(mentionId))) {
      throw new CoreError("CONFLICT", `duplicate mention_id ${mentionId}`);
    }
    seenIdsInBatch.add(mentionId);
    stagedCandidates.push({ status: "staged", mention: result.mention });
  }

  if (replaceRoot && sawRejection) {
    const abortedAdmissions: (MentionAdmissionResult & { status: "rejected" })[] = stagedCandidates.map((item) =>
      item.status === "rejected"
        ? item
        : {
            status: "rejected",
            mention_id: item.mention.mention_id,
            reason: "batch_replacement_aborted",
            detail: "atomic exposure replacement aborted due to rejected candidate in batch"
          }
    );
    return {
      committed: false,
      exposure_ref: existing?.slices.at(-1)?.exposure_ref ?? null,
      catalog,
      admissions: abortedAdmissions,
      staged_candidates: stagedCandidates
    };
  }

  const exposureRef = `E${store.nextExposureOrdinal}`;
  const committedMentions: AdmittedMention[] = [];
  const admissions: MentionAdmissionResult[] = [];
  for (const item of stagedCandidates) {
    if (item.status === "rejected") {
      admissions.push(item);
      continue;
    }
    const boundMention: AdmittedMention = { ...item.mention, exposure_ref: exposureRef };
    committedMentions.push(boundMention);
    admissions.push({ status: "admitted", mention: boundMention });
  }

  if (fullReplace) withdrawSourceExposure(store, exposure.root_id);
  else for (const slice of withdrawnSlices) purgeSliceDependencies(store, slice);

  store.nextExposureOrdinal += 1;
  for (const mention of committedMentions) store.mentionsById.set(mention.mention_id, mention);
  const nextSlice: ExposedSlice = {
    exposure_ref: exposureRef,
    start_byte: exposure.start_byte,
    end_byte: exposure.end_byte,
    catalog,
    mentions: committedMentions
  };
  store.exposures.set(exposure.root_id, {
    source_version: exposure.source_version,
    content_digest: exposure.content_digest,
    slices: [...survivingSlices, nextSlice]
  });
  return { committed: true, exposure_ref: exposureRef, catalog, admissions, staged_candidates: stagedCandidates };
}

/** Adds a span-supported equality edge E (requiring active endpoints, valid spans, and compatibility keys). */
export function addMentionEqualityEdge(
  store: MentionObservationStore,
  edgeInput: MentionEqualityEdge
): StoredMentionEqualityEdge {
  const edge = MentionEqualityEdgeSchema.parse(edgeInput);
  const { left, right, supportingSpans } = resolveEdgeEndpointsAndSpans(
    store,
    edge.left_mention_id,
    edge.right_mention_id,
    edge.supporting_span_ids
  );
  if (left.root_id !== right.root_id && edge.compatibility_keys.length === 0) {
    throw new CoreError("VALIDATION", `cross-record equality edge ${edge.edge_id} requires compatibility_keys`);
  }
  const stored: StoredMentionEqualityEdge = { ...edge, supporting_spans: supportingSpans };
  store.equalityEdges.set(edge.edge_id, stored);
  return stored;
}

/** Adds a span-supported difference edge Delta between two admitted mentions. */
export function addMentionDifferenceEdge(
  store: MentionObservationStore,
  edgeInput: MentionDifferenceEdge
): StoredMentionDifferenceEdge {
  const edge = MentionDifferenceEdgeSchema.parse(edgeInput);
  const { supportingSpans } = resolveEdgeEndpointsAndSpans(
    store,
    edge.left_mention_id,
    edge.right_mention_id,
    edge.supporting_span_ids
  );
  const stored: StoredMentionDifferenceEdge = { ...edge, supporting_spans: supportingSpans };
  store.differenceEdges.set(edge.edge_id, stored);
  return stored;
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
  const remainingPhysicalSpans = new Set<string>();
  if (allRemovedSlices === undefined) {
    for (const slice of store.exposures.get(rootId)?.slices ?? []) {
      if (slice === targetSlice) continue;
      for (const span of slice.catalog.spans) remainingPhysicalSpans.add(spanPhysicalKey(span));
    }
  }
  const removedPhysicalSpans = new Set(
    targetSlice.catalog.spans.map(spanPhysicalKey).filter((key) => !remainingPhysicalSpans.has(key))
  );
  const removedMentions = new Set(targetSlice.mentions.map((mention) => mention.mention_id));
  for (const mentionId of removedMentions) store.mentionsById.delete(mentionId);

  const isEdgeInvalidated = (edge: StoredMentionEqualityEdge | StoredMentionDifferenceEdge): boolean =>
    removedMentions.has(edge.left_mention_id) ||
    removedMentions.has(edge.right_mention_id) ||
    edge.supporting_spans.some((span) => removedPhysicalSpans.has(spanPhysicalKey(span)));

  const removedEq: string[] = [];
  for (const [edgeId, edge] of store.equalityEdges) {
    if (isEdgeInvalidated(edge)) {
      store.equalityEdges.delete(edgeId);
      removedEq.push(edgeId);
    }
  }
  const removedDiff: string[] = [];
  for (const [edgeId, edge] of store.differenceEdges) {
    if (isEdgeInvalidated(edge)) {
      store.differenceEdges.delete(edgeId);
      removedDiff.push(edgeId);
    }
  }
  return { removedMentions: [...removedMentions], removedEq, removedDiff };
}

/** DRed replacement: stages catalog and candidate validation first, then withdraws old root support atomically. */
export function replaceSourceExposure(
  store: MentionObservationStore,
  exposure: SourceExposureDescriptor,
  candidates: readonly MentionCandidateInput[],
  options?: SpanCatalogOptions,
  meter?: SourceSemanticResourceLedger
): InternalExposureAdmissionOutcome {
  return admitSourceExposureMentionsInternal(store, exposure, candidates, options, meter, true);
}

/** Collects active catalog spans keyed by span_id (prefer `AdmittedMention.holder_span`/`time_span` when available). */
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

  const edgeSupported = (edge: StoredMentionEqualityEdge | StoredMentionDifferenceEdge) => {
    if (!activeIds.has(edge.left_mention_id) || !activeIds.has(edge.right_mention_id)) return false;
    if (mergedIntervals === undefined) return true;
    return edge.supporting_spans.every((span) => isSpanPhysicallyCovered(span, mergedIntervals));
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
    buildContractedComponent(group, idx, internalConflict.has(idx), policy, conflictDetails)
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

function spanPhysicalKey(span: Pick<IssuedSpanEntry, "root_id" | "source_version" | "content_digest" | "abs_start" | "abs_end">): string {
  return canonicalJson([span.root_id, span.source_version, span.content_digest, span.abs_start, span.abs_end]);
}

function spanRangeKey(span: Pick<IssuedSpanEntry, "root_id" | "abs_start" | "abs_end">): string {
  return canonicalJson([span.root_id, span.abs_start, span.abs_end]);
}

function dedupeSpansByPhysicalIdentity(spans: readonly IssuedSpanEntry[]): readonly IssuedSpanEntry[] {
  const seen = new Set<string>();
  const unique: IssuedSpanEntry[] = [];
  for (const span of spans) {
    const key = spanPhysicalKey(span);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(span);
  }
  return unique;
}

function collectAllSlices(store: MentionObservationStore): readonly ExposedSlice[] {
  const slices: ExposedSlice[] = [];
  for (const bundle of store.exposures.values()) slices.push(...bundle.slices);
  return slices;
}

function findSliceForMention(slices: readonly ExposedSlice[], mention: AdmittedMention): ExposedSlice | undefined {
  if (mention.exposure_ref !== undefined) {
    const byRef = slices.find((s) => s.exposure_ref === mention.exposure_ref);
    if (byRef !== undefined) return byRef;
  }
  return slices.find(
    (s) =>
      s.catalog.exposure.root_id === mention.root_id &&
      s.start_byte <= mention.mention_span.abs_start &&
      mention.mention_span.abs_end <= s.end_byte
  );
}

function resolveUniqueBareSpan(
  ref: string,
  candidateSlices: readonly ExposedSlice[],
  scopeLabel: string
): IssuedSpanEntry | undefined {
  const matches: IssuedSpanEntry[] = [];
  for (const slice of candidateSlices) {
    for (const span of slice.catalog.spans) {
      if (span.span_id === ref) matches.push(span);
    }
  }
  if (matches.length === 0) return undefined;
  const distinctRanges = new Set(matches.map(spanRangeKey));
  if (distinctRanges.size > 1) {
    throw new CoreError(
      "VALIDATION",
      `ambiguous bare supporting span_id ${ref} across ${scopeLabel}; qualify with E<n>:${ref}`
    );
  }
  return matches[0]!;
}

function resolveEdgeEndpointsAndSpans(
  store: MentionObservationStore,
  leftId: string,
  rightId: string,
  supportingSpanIds: readonly string[] | undefined
): Readonly<{ left: AdmittedMention; right: AdmittedMention; supportingSpans: readonly IssuedSpanEntry[] }> {
  const left = store.mentionsById.get(leftId);
  const right = store.mentionsById.get(rightId);
  if (left === undefined || right === undefined) {
    throw new CoreError("NOT_FOUND", `edge endpoints (${leftId}, ${rightId}) must both be admitted mentions`);
  }
  if (supportingSpanIds === undefined) {
    return { left, right, supportingSpans: dedupeSpansByPhysicalIdentity([left.mention_span, right.mention_span]) };
  }
  const allSlices = collectAllSlices(store);
  const sliceByRef = new Map(allSlices.map((s) => [s.exposure_ref, s]));
  const endpointSlices: ExposedSlice[] = [];
  for (const mention of [left, right]) {
    const slice = findSliceForMention(allSlices, mention);
    if (slice !== undefined && !endpointSlices.includes(slice)) endpointSlices.push(slice);
  }
  const resolved: IssuedSpanEntry[] = [];
  for (const ref of supportingSpanIds) {
    const qualified = QUALIFIED_SPAN_REF_RE.exec(ref);
    if (qualified !== null) {
      const slice = sliceByRef.get(qualified[1]!);
      const span = slice?.catalog.spans.find((s) => s.span_id === qualified[2]!);
      if (span === undefined) {
        throw new CoreError("NOT_FOUND", `supporting span_id ${ref} is not in an active exposure catalog`);
      }
      resolved.push(span);
      continue;
    }
    const fromEndpoints = resolveUniqueBareSpan(ref, endpointSlices, "endpoint exposure slices");
    if (fromEndpoints !== undefined) {
      resolved.push(fromEndpoints);
      continue;
    }
    const fromStore = resolveUniqueBareSpan(ref, allSlices, "multiple active exposure slices");
    if (fromStore === undefined) {
      throw new CoreError("NOT_FOUND", `supporting span_id ${ref} is not in an active exposure catalog`);
    }
    resolved.push(fromStore);
  }
  return { left, right, supportingSpans: dedupeSpansByPhysicalIdentity(resolved) };
}
