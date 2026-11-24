import {
  SoulRecallPassageResponseSchema,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  sourceEvidenceRootKey,
  stableCanonicalStringify,
  type InformationIndex,
  type PassageContinuity,
  type PassageDirectoryAttribution,
  type RecallMemberIndexLine,
  type SoulMemorySearchDegradationReason
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { preparedDeliveryId } from "./index-continuation.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import { encodeIndexResults, encodeRecallPageResponse } from "./recall-page-encoding.js";
import { deliveryBudgetOf, type RecallPageFit } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import {
  PASSAGE_FRAGMENT_CAP_LADDER,
  collectDeliveredIntervalsByRoot,
  findEarliestIntersectingOccurrence,
  mergeIntervals,
  subtractIntervals,
  type ByteInterval
} from "./passage-match-intervals.js";

type ProjectPassageRecallOptions = NonNullable<Parameters<typeof projectPassageRecallResponse>[1]>;
export type PassageItemEnrichment = NonNullable<ProjectPassageRecallOptions["enrichmentByEntryKey"]>[string];
export type PassageItemEnrichmentFragment = NonNullable<PassageItemEnrichment["extra_fragments"]>[number];

export type PassageProjectionChoice = Readonly<{
  readonly include_directory: boolean;
  readonly include_continuity: boolean;
  readonly include_attribution: boolean;
  readonly degradation_reason?: SoulMemorySearchDegradationReason | null;
}>;

type PassageSettledSurface = Readonly<{
  readonly member_index?: readonly RecallMemberIndexLine[];
  readonly continuity_by_label?: Readonly<Record<string, PassageContinuity>>;
  readonly directory_attribution_by_label?: Readonly<Record<string, PassageDirectoryAttribution>>;
  readonly degradation_reason?: SoulMemorySearchDegradationReason | null;
}>;

type PassageDeliverySettlement = Readonly<{
  readonly passage_enrichment: Readonly<Record<string, PassageItemEnrichment>> | null;
  readonly settled_surface?: PassageSettledSurface;
}>;

export type PassagePageEnrichmentAttempt = Readonly<{
  readonly entry_key: string;
  readonly root_id: string;
  readonly match: Readonly<{ readonly start_byte: number; readonly end_byte: number }>;
  readonly base_span: Readonly<{ readonly content_start: number; readonly content_end: number }>;
  readonly verified_occurrence?: Readonly<{
    readonly occurrence_id: string;
    readonly start_byte: number;
    readonly end_byte: number;
    readonly recorded_role: string | null;
  }>;
  readonly read_window?: Readonly<{
    readonly content_start: number;
    readonly content_end: number;
    readonly bytes_read: number;
  }>;
  readonly open_at?: number;
  readonly tried_caps: readonly number[];
  readonly rejected_reasons: readonly string[];
  readonly accepted_fragment?: Readonly<{
    readonly start_byte: number;
    readonly end_byte: number;
    readonly bytes: number;
    readonly text_sha256: string;
  }>;
}>;

export type PassageEnrichmentCapture = Readonly<{
  readonly settled_base: Readonly<{
    readonly index: InformationIndex;
    readonly previews: readonly (readonly [string, string])[];
    readonly metadata: Readonly<Record<string, RecallSourceMetadata>>;
    readonly bytes: number;
    readonly result_count: number;
    readonly used_row_bytes: number;
    readonly base_passage_json_bytes: number;
    readonly base_passage_text_bytes: number;
  }>;
  readonly allowance: Readonly<{
    readonly max_total_tokens: number;
    readonly max_encoded_bytes: number;
    readonly remaining_work: number;
    readonly remaining_memory_bytes: number;
    readonly retention_bytes: number;
  }>;
  readonly by_entry_key: Readonly<Record<string, PassageItemEnrichment>>;
  readonly attempts: readonly PassagePageEnrichmentAttempt[];
  readonly settled_surface?: PassageSettledSurface;
  readonly representation: Readonly<{
    readonly response_view: "passage";
    readonly disclosure_codec: "default" | "page_delta";
    readonly page_budget: number;
    readonly first_recorded_message_only: boolean;
    readonly final_passage_json_bytes: number;
    readonly final_passage_text_bytes: number;
    readonly final_passage_sha256: string;
    readonly final_passage_text_sha256: string;
    readonly enrichment_retention_bytes: number;
  }>;
}>;

export type BudgetTracker = {
  remainingRowBytes: number;
  remainingEnvelopeBytes: number;
  basePassageJsonBytes: number;
  basePassageTextBytes: number;
  remainingWork: number;
  retainedEnrichmentBytes: number;
  readonly maxEncodedBytes: number;
  readonly availableSourceMemory: number;
  readonly availableRetentionBytes: number;
};

export type CandidateMeasure =
  | Readonly<{
      readonly fits: true;
      readonly rowCharge: number;
      readonly envelopeDelta: number;
      readonly jsonBytes: number;
      readonly textBytes: number;
      readonly retentionBytes: number;
    }>
  | Readonly<{ readonly fits: false; readonly reason: string }>;

/** Measure settled passage base JSON, rendered text, and row budget bytes before additive enrichment. */
export function encodePassageBase(
  fitted: RecallPageFit,
  request: ConditionalFieldRecallRequest,
  requestDigest: string,
  firstRecordedMessageOnly: boolean
) {
  const budget = deliveryBudgetOf(request);
  const baseResults = encodeIndexResults(
    fitted.index,
    fitted.previews,
    budget.max_total_tokens,
    fitted.metadata,
    undefined,
    undefined,
    {
      dependency_byte_limit: Number.MAX_SAFE_INTEGER,
      ...(firstRecordedMessageOnly ? { first_recorded_message_only: true } : {})
    }
  );
  const baseUsedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const baseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, fitted.index)}`,
    index: fitted.index,
    results: baseResults,
    active_constraints: request.governance?.constraints ?? [],
    active_constraints_count: request.governance?.total_count ?? null,
    active_constraints_completeness: request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  const basePassage = projectPassageRecallResponse(baseWire);
  const basePassageJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
  const basePassageTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
  return { budget, baseResults, baseUsedRowBytes, baseWire, basePassageJsonBytes, basePassageTextBytes };
}

/** Measure JSON, rendered text, and retention deltas for a candidate enrichment map. */
export function measureCandidateEnrichment(params: Readonly<{
  readonly baseWire: ReturnType<typeof encodeRecallPageResponse>;
  readonly candidateMap: Readonly<Record<string, PassageItemEnrichment>>;
  readonly fragBytes: number;
  readonly tracker: BudgetTracker;
}>): CandidateMeasure {
  const { baseWire, candidateMap, fragBytes, tracker } = params;
  const retentionBytes = recallRetentionBytes(candidateMap);
  if (retentionBytes > tracker.availableRetentionBytes) {
    return { fits: false, reason: "retention_budget_exceeded" };
  }
  const candidatePassage = projectPassageRecallResponse(baseWire, { enrichmentByEntryKey: candidateMap });
  const jsonBytes = Buffer.byteLength(JSON.stringify(candidatePassage), "utf8");
  const textBytes = Buffer.byteLength(renderPassageRecallText(candidatePassage), "utf8");
  const jsonDelta = Math.max(0, jsonBytes - tracker.basePassageJsonBytes);
  const textDelta = Math.max(0, textBytes - tracker.basePassageTextBytes);
  const rowCharge = Math.max(fragBytes, jsonDelta);
  const envelopeDelta = Math.max(jsonDelta, textDelta);
  if (rowCharge > tracker.remainingRowBytes) return { fits: false, reason: "row_budget_exceeded" };
  if (
    envelopeDelta > tracker.remainingEnvelopeBytes ||
    jsonBytes > tracker.maxEncodedBytes ||
    textBytes > tracker.maxEncodedBytes
  ) {
    return { fits: false, reason: "envelope_budget_exceeded" };
  }
  return { fits: true, rowCharge, envelopeDelta, jsonBytes, textBytes, retentionBytes };
}

export function commitTrackerFit(tracker: BudgetTracker, measure: Extract<CandidateMeasure, { readonly fits: true }>): void {
  tracker.remainingRowBytes -= measure.rowCharge;
  tracker.remainingEnvelopeBytes -= measure.envelopeDelta;
  tracker.basePassageJsonBytes = measure.jsonBytes;
  tracker.basePassageTextBytes = measure.textBytes;
  tracker.retainedEnrichmentBytes = measure.retentionBytes;
}

/** Refit retained passage enrichment cleanly under the current replay allowance. */
export function refitPassageEnrichment(params: Readonly<{
  readonly enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined;
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly requestDigest: string;
  readonly remainingMemoryBytes: number;
  readonly firstRecordedMessageOnly?: boolean;
}>): Readonly<Record<string, PassageItemEnrichment>> | undefined {
  const { enrichment, fitted, request, requestDigest, remainingMemoryBytes } = params;
  if (request.response_view !== "passage" || enrichment === undefined) return undefined;
  const keys = Object.keys(enrichment);
  if (keys.length === 0) return undefined;
  try {
    const base = encodePassageBase(fitted, request, requestDigest, params.firstRecordedMessageOnly === true);
    const tracker: BudgetTracker = {
      remainingRowBytes: Math.max(0, base.budget.max_total_tokens - base.baseUsedRowBytes),
      remainingEnvelopeBytes: Math.max(0, base.budget.max_encoded_bytes - fitted.bytes),
      basePassageJsonBytes: base.basePassageJsonBytes,
      basePassageTextBytes: base.basePassageTextBytes,
      remainingWork: 0,
      retainedEnrichmentBytes: 0,
      maxEncodedBytes: base.budget.max_encoded_bytes,
      availableSourceMemory: Math.max(0, remainingMemoryBytes),
      availableRetentionBytes: Math.max(0, remainingMemoryBytes)
    };
    const refitted: Record<string, PassageItemEnrichment> = {};
    for (const entry of fitted.index.entries) {
      const key = indexEntryCacheKey(entry);
      const item = enrichment[key];
      if (item === undefined) continue;
      if (item.extra_fragments !== undefined && item.extra_fragments.length > 0) {
        const fragBytes = item.extra_fragments.reduce((sum, f) => sum + (f.end_byte - f.start_byte), 0);
        const fullMeasure = measureCandidateEnrichment({
          baseWire: base.baseWire,
          candidateMap: { ...refitted, [key]: item },
          fragBytes,
          tracker
        });
        if (fullMeasure.fits) {
          refitted[key] = item;
          commitTrackerFit(tracker, fullMeasure);
          continue;
        }
      }
      if (item.open_at !== undefined) {
        const openAtOnly = { open_at: item.open_at };
        const openAtMeasure = measureCandidateEnrichment({
          baseWire: base.baseWire,
          candidateMap: { ...refitted, [key]: openAtOnly },
          fragBytes: 0,
          tracker
        });
        if (openAtMeasure.fits) {
          refitted[key] = openAtOnly;
          commitTrackerFit(tracker, openAtMeasure);
        }
      }
    }
    return Object.keys(refitted).length === 0 ? undefined : refitted;
  } catch {
    return undefined;
  }
}

/** Single authority checking whether a handler-settled enrichment is a strict subset of prepared enrichment. */
export function isPassageEnrichmentSubset(
  candidate: Readonly<Record<string, PassageItemEnrichment>> | null | undefined,
  prepared: Readonly<Record<string, PassageItemEnrichment>> | undefined
): boolean {
  if (candidate === undefined || candidate === null) return true;
  const entries = Object.entries(candidate);
  if (entries.length === 0) return true;
  if (prepared === undefined) return false;
  for (const [key, item] of entries) {
    const base = prepared[key];
    if (base === undefined) return false;
    if (item.open_at !== undefined && item.open_at !== base.open_at) return false;
    if (item.extra_fragments !== undefined) {
      if (base.extra_fragments === undefined) return false;
      if (stableCanonicalStringify(item.extra_fragments) !== stableCanonicalStringify(base.extra_fragments)) {
        return false;
      }
    }
  }
  return true;
}

function encodeSettledBaseWire(
  settledBase: PassageEnrichmentCapture["settled_base"],
  maxTotalTokens: number,
  firstRecordedMessageOnly: boolean,
  request: Pick<ConditionalFieldRecallRequest, "governance">,
  requestDigest: string
) {
  const baseResults = encodeIndexResults(
    settledBase.index,
    new Map(settledBase.previews),
    maxTotalTokens,
    settledBase.metadata,
    undefined,
    undefined,
    {
      dependency_byte_limit: Number.MAX_SAFE_INTEGER,
      ...(firstRecordedMessageOnly ? { first_recorded_message_only: true } : {})
    }
  );
  const usedRowBytes = baseResults.reduce((sum, row) => sum + row.budget_state.token_estimate, 0);
  const baseWire = encodeRecallPageResponse({
    delivery_id: `delivery_${preparedDeliveryId(requestDigest, settledBase.index)}`,
    index: settledBase.index,
    results: baseResults,
    active_constraints: request.governance?.constraints ?? [],
    active_constraints_count: request.governance?.total_count ?? null,
    active_constraints_completeness: request.governance?.completeness ?? "incomplete",
    degradation_reason: null
  });
  return { baseResults, usedRowBytes, baseWire };
}

function applySettledSurfaceProjection(
  baseWire: ReturnType<typeof encodeRecallPageResponse>,
  settledSurface: PassageSettledSurface | undefined,
  enrichmentByEntryKey?: Readonly<Record<string, PassageItemEnrichment>>
) {
  const wire = settledSurface === undefined
    ? baseWire
    : {
        ...baseWire,
        ...(settledSurface.degradation_reason === undefined ? {} : { degradation_reason: settledSurface.degradation_reason }),
        ...(settledSurface.member_index === undefined || settledSurface.member_index.length === 0
          ? {}
          : { member_index: settledSurface.member_index })
      };
  const hasEnrichment = enrichmentByEntryKey !== undefined && Object.keys(enrichmentByEntryKey).length > 0;
  const options: ProjectPassageRecallOptions = {
    ...(settledSurface?.continuity_by_label === undefined ? {} : { continuityByLabel: settledSurface.continuity_by_label }),
    ...(settledSurface?.directory_attribution_by_label === undefined
      ? {}
      : { directoryAttributionByLabel: settledSurface.directory_attribution_by_label }),
    ...(hasEnrichment ? { enrichmentByEntryKey } : {})
  };
  return projectPassageRecallResponse(wire, Object.keys(options).length === 0 ? undefined : options);
}

/** Reconcile a pre-ack passage enrichment capture with the exact worker-authorized settlement acknowledged by the handler. */
export function reconcileSettledPassageEnrichmentCapture(
  capture: PassageEnrichmentCapture,
  settlement: PassageDeliverySettlement | Readonly<Record<string, PassageItemEnrichment>> | null,
  request: Pick<ConditionalFieldRecallRequest, "governance">,
  requestDigest: string
): PassageEnrichmentCapture {
  const isEnvelope =
    settlement !== null &&
    typeof settlement === "object" &&
    "passage_enrichment" in settlement &&
    (settlement.passage_enrichment === null || typeof settlement.passage_enrichment === "object");
  const rawEnrichment = isEnvelope
    ? (settlement as PassageDeliverySettlement).passage_enrichment
    : (settlement as Readonly<Record<string, PassageItemEnrichment>> | null);
  const settledSurface = isEnvelope ? (settlement as PassageDeliverySettlement).settled_surface : capture.settled_surface;
  const nextMap: Readonly<Record<string, PassageItemEnrichment>> = rawEnrichment === null
    ? {}
    : structuredClone(rawEnrichment);
  if (!isPassageEnrichmentSubset(nextMap, capture.by_entry_key)) {
    throw new CoreError("CONFLICT", "settled passage_enrichment is not a subset of captured enrichment");
  }
  const { settled_base, allowance, representation } = capture;
  const { baseWire } = encodeSettledBaseWire(
    settled_base,
    allowance.max_total_tokens,
    representation.first_recorded_message_only,
    request,
    requestDigest
  );
  const finalPassage = applySettledSurfaceProjection(baseWire, settledSurface, nextMap);
  const finalJson = JSON.stringify(finalPassage);
  const finalText = renderPassageRecallText(finalPassage);
  return {
    ...capture,
    by_entry_key: nextMap,
    ...(settledSurface === undefined ? {} : { settled_surface: structuredClone(settledSurface) }),
    representation: {
      ...representation,
      final_passage_json_bytes: Buffer.byteLength(finalJson, "utf8"),
      final_passage_text_bytes: Buffer.byteLength(finalText, "utf8"),
      final_passage_sha256: fieldContractSha256(finalJson),
      final_passage_text_sha256: fieldContractSha256(finalText),
      enrichment_retention_bytes: Object.keys(nextMap).length === 0 ? 0 : recallRetentionBytes(nextMap)
    }
  };
}

export type ExpectedPassageReplayFit = Pick<
  RecallPageFit,
  "index" | "previews" | "metadata" | "bytes" | "result_count"
> & Readonly<{ readonly first_recorded_message_only?: boolean }>;

function stripSemanticDependencies(
  metadata: Readonly<Record<string, RecallSourceMetadata>>
): Readonly<Record<string, Omit<RecallSourceMetadata, "semantic_dependencies">>> {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => {
      const { semantic_dependencies: _deps, ...ordinary } = value;
      return [key, ordinary];
    })
  );
}

function isNonNegSafeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function verifyExpectedSettledBase(
  capture: PassageEnrichmentCapture,
  request: Pick<ConditionalFieldRecallRequest, "governance"> & Partial<Pick<ConditionalFieldRecallRequest, "budget" | "requested_budget" | "delivery_budget">>,
  expectedFit?: ExpectedPassageReplayFit
): string | null {
  const { settled_base, allowance, representation } = capture;
  if (
    !isNonNegSafeInt(allowance.max_total_tokens) ||
    !isNonNegSafeInt(allowance.max_encoded_bytes) ||
    !isNonNegSafeInt(allowance.remaining_work) ||
    !isNonNegSafeInt(allowance.remaining_memory_bytes) ||
    !isNonNegSafeInt(allowance.retention_bytes)
  ) {
    return "passage_enrichment allowance contains invalid numeric values";
  }
  if (request.delivery_budget !== undefined || request.budget !== undefined) {
    const expectedBudget = deliveryBudgetOf(request as ConditionalFieldRecallRequest);
    if (
      allowance.max_total_tokens !== expectedBudget.max_total_tokens ||
      allowance.max_encoded_bytes !== expectedBudget.max_encoded_bytes
    ) {
      return "passage_enrichment allowance differs from request delivery_budget";
    }
  }
  if (expectedFit === undefined) return null;
  if (settled_base.result_count !== expectedFit.result_count) {
    return "passage_enrichment settled_base result_count differs from replayed fit";
  }
  if (stableCanonicalStringify(settled_base.index) !== stableCanonicalStringify(expectedFit.index)) {
    return "passage_enrichment settled_base index differs from replayed fit";
  }
  const capturedPreviews = new Map(settled_base.previews);
  if (capturedPreviews.size !== settled_base.previews.length || capturedPreviews.size !== expectedFit.previews.size) {
    return "passage_enrichment settled_base previews differ from replayed fit";
  }
  for (const [key, value] of expectedFit.previews) {
    if (capturedPreviews.get(key) !== value) {
      return "passage_enrichment settled_base preview content differs from replayed fit";
    }
  }
  const exactMeta = stableCanonicalStringify(settled_base.metadata) === stableCanonicalStringify(expectedFit.metadata);
  if (exactMeta) {
    if (settled_base.bytes !== expectedFit.bytes) {
      return "passage_enrichment settled_base bytes differ from replayed fit";
    }
  } else {
    if (
      stableCanonicalStringify(stripSemanticDependencies(settled_base.metadata)) !==
      stableCanonicalStringify(stripSemanticDependencies(expectedFit.metadata))
    ) {
      return "passage_enrichment settled_base metadata differs from replayed fit";
    }
    if (settled_base.bytes < expectedFit.bytes || settled_base.bytes > allowance.max_encoded_bytes) {
      return "passage_enrichment settled_base bytes inconsistent with replayed fit";
    }
  }
  const expectedCodec = expectedFit.index.representation.disclosure_codec === "page_delta" ? "page_delta" : "default";
  if (
    representation.disclosure_codec !== expectedCodec ||
    representation.page_budget !== expectedFit.index.representation.page_budget ||
    representation.first_recorded_message_only !== (expectedFit.first_recorded_message_only === true)
  ) {
    return "passage_enrichment representation differs from replayed fit";
  }
  return null;
}

function verifySingleEnrichmentAttempt(
  attempt: PassagePageEnrichmentAttempt,
  entry: InformationIndex["entries"][number],
  payloadAvailable: boolean,
  deliveredByRoot: Map<string, ByteInterval[]>,
  completeEndByRoot: ReadonlyMap<string, number>
): string | null {
  if (
    !payloadAvailable ||
    entry.target.kind !== "source_evidence" ||
    entry.target.root_kind !== "source_record" ||
    entry.target.root_id !== attempt.root_id ||
    entry.target.span === undefined
  ) {
    return "passage_enrichment attempt target differs from index entry";
  }
  const navLoc = entry.navigation?.location;
  if (
    !isNonNegSafeInt(attempt.base_span.content_start) ||
    !isNonNegSafeInt(attempt.base_span.content_end) ||
    !isNonNegSafeInt(attempt.match.start_byte) ||
    !isNonNegSafeInt(attempt.match.end_byte) ||
    attempt.match.end_byte <= attempt.match.start_byte ||
    navLoc === undefined ||
    attempt.match.start_byte !== navLoc.start_byte ||
    attempt.match.end_byte !== navLoc.end_byte ||
    attempt.base_span.content_start !== entry.target.span.content_start ||
    attempt.base_span.content_end !== entry.target.span.content_end
  ) {
    return "passage_enrichment attempt span or match differs from index entry";
  }
  const rootKey = sourceEvidenceRootKey(entry.target);
  const delivered = deliveredByRoot.get(rootKey) ?? [];
  const completeEnd = completeEndByRoot.get(rootKey);
  const effectiveMatchEnd = completeEnd === undefined ? attempt.match.end_byte : Math.min(attempt.match.end_byte, completeEnd);
  const unreadMatchSub = subtractIntervals({ start: attempt.match.start_byte, end: effectiveMatchEnd }, delivered);
  if (unreadMatchSub.length === 0) {
    return "passage_enrichment attempt match is already covered or beyond complete extent";
  }
  let overlapStart = 0;
  let overlapEnd = 0;
  let unreadOccSpan: ByteInterval | undefined;
  if (attempt.verified_occurrence !== undefined) {
    const occ = attempt.verified_occurrence;
    if (
      typeof occ.occurrence_id !== "string" ||
      !isNonNegSafeInt(occ.start_byte) ||
      !isNonNegSafeInt(occ.end_byte) ||
      occ.end_byte <= occ.start_byte ||
      (occ.recorded_role !== null && typeof occ.recorded_role !== "string")
    ) {
      return "passage_enrichment attempt verified_occurrence is malformed";
    }
    const earliest = findEarliestIntersectingOccurrence(
      [{ occurrence_id: occ.occurrence_id, start_byte: occ.start_byte, end_byte: occ.end_byte, role: occ.recorded_role }],
      unreadMatchSub
    );
    if (earliest === undefined) {
      return "passage_enrichment attempt verified_occurrence does not intersect unread match";
    }
    overlapStart = earliest.overlapStart;
    overlapEnd = earliest.overlapEnd;
    unreadOccSpan = subtractIntervals({ start: occ.start_byte, end: occ.end_byte }, delivered)
      .find((sub) => overlapStart >= sub.start && overlapStart < sub.end);
    if (unreadOccSpan === undefined) {
      return "passage_enrichment attempt verified_occurrence lacks unread span at match overlap";
    }
  }
  if (attempt.open_at !== undefined) {
    if (
      !isNonNegSafeInt(attempt.open_at) ||
      unreadOccSpan === undefined ||
      attempt.open_at < overlapStart ||
      attempt.open_at >= overlapEnd ||
      attempt.open_at < unreadOccSpan.start ||
      attempt.open_at >= unreadOccSpan.end
    ) {
      return "passage_enrichment attempt open_at outside unread match overlap";
    }
  }
  if (attempt.accepted_fragment !== undefined) {
    const frag = attempt.accepted_fragment;
    if (
      unreadOccSpan === undefined ||
      !isNonNegSafeInt(frag.start_byte) ||
      !isNonNegSafeInt(frag.end_byte) ||
      !isNonNegSafeInt(frag.bytes) ||
      typeof frag.text_sha256 !== "string" ||
      frag.bytes <= 0 ||
      frag.bytes > PASSAGE_FRAGMENT_CAP_LADDER[0] ||
      frag.end_byte - frag.start_byte !== frag.bytes ||
      frag.start_byte < unreadOccSpan.start ||
      frag.end_byte > unreadOccSpan.end ||
      Math.min(frag.end_byte, overlapEnd) <= Math.max(frag.start_byte, overlapStart)
    ) {
      return "passage_enrichment attempt accepted_fragment outside unread match overlap";
    }
    if (attempt.open_at !== undefined && attempt.open_at >= frag.start_byte && attempt.open_at < frag.end_byte) {
      return "passage_enrichment attempt open_at already covered by accepted_fragment";
    }
    deliveredByRoot.set(rootKey, mergeIntervals([...delivered, { start: frag.start_byte, end: frag.end_byte }]));
  }
  return null;
}

function verifyEnrichmentEntriesAgainstAttempts(
  settledIndex: InformationIndex,
  baseResults: ReturnType<typeof encodeIndexResults>,
  byEntryKey: Readonly<Record<string, PassageItemEnrichment>>,
  attempts: readonly PassagePageEnrichmentAttempt[]
): string | null {
  const entryByKey = new Map(
    settledIndex.entries.map((entry, idx) => [indexEntryCacheKey(entry), { entry, idx }] as const)
  );
  const { deliveredByRoot, completeEndByRoot } = collectDeliveredIntervalsByRoot(settledIndex.entries, baseResults);
  const attemptByKey = new Map<string, PassagePageEnrichmentAttempt>();
  const attemptFragmentsByRoot = new Map<string, number>();
  let lastEntryIdx = -1;
  for (const attempt of attempts) {
    if (attemptByKey.has(attempt.entry_key)) {
      return "passage_enrichment duplicate attempt entry_key";
    }
    const found = entryByKey.get(attempt.entry_key);
    if (found === undefined) {
      return "passage_enrichment attempt references unknown index entry";
    }
    if (found.idx <= lastEntryIdx) {
      return "passage_enrichment attempts out of settled index order";
    }
    lastEntryIdx = found.idx;
    const attemptError = verifySingleEnrichmentAttempt(
      attempt,
      found.entry,
      baseResults[found.idx]?.payload_available === true,
      deliveredByRoot,
      completeEndByRoot
    );
    if (attemptError !== null) return attemptError;
    if (attempt.accepted_fragment !== undefined && found.entry.target.kind === "source_evidence") {
      const rootKey = sourceEvidenceRootKey(found.entry.target);
      const count = (attemptFragmentsByRoot.get(rootKey) ?? 0) + 1;
      if (count > 1) return "passage_enrichment attempts exceed one fragment per root";
      attemptFragmentsByRoot.set(rootKey, count);
    }
    attemptByKey.set(attempt.entry_key, attempt);
  }
  const fragmentsByRoot = new Map<string, number>();
  for (const [entryKey, entryEnrich] of Object.entries(byEntryKey)) {
    const found = entryByKey.get(entryKey);
    if (found === undefined) {
      return "passage_enrichment references unknown index entry";
    }
    const entry = found.entry;
    const hasFrags = entryEnrich.extra_fragments !== undefined && entryEnrich.extra_fragments.length > 0;
    if (entryEnrich.open_at === undefined && !hasFrags) {
      return "passage_enrichment entry is empty";
    }
    const attempt = attemptByKey.get(entryKey);
    if (attempt === undefined) {
      return "passage_enrichment entry missing corresponding attempt";
    }
    if (attempt.verified_occurrence === undefined) {
      return "passage_enrichment emitted without verified_occurrence";
    }
    const occ = attempt.verified_occurrence;
    if (entryEnrich.open_at !== undefined) {
      if (!isNonNegSafeInt(entryEnrich.open_at) || attempt.open_at === undefined || entryEnrich.open_at !== attempt.open_at) {
        return "passage_enrichment open_at differs from attempt";
      }
      if (entryEnrich.open_at < occ.start_byte || entryEnrich.open_at >= occ.end_byte) {
        return "passage_enrichment open_at outside verified_occurrence";
      }
    }
    if (hasFrags) {
      if (entryEnrich.extra_fragments!.length > 1 || attempt.accepted_fragment === undefined) {
        return "passage_enrichment fragment missing accepted_fragment attempt";
      }
      const frag = entryEnrich.extra_fragments![0]!;
      const expected = attempt.accepted_fragment;
      if (
        !isNonNegSafeInt(frag.start_byte) ||
        !isNonNegSafeInt(frag.end_byte) ||
        typeof frag.text !== "string" ||
        frag.start_byte !== expected.start_byte ||
        frag.end_byte !== expected.end_byte ||
        frag.end_byte - frag.start_byte !== expected.bytes ||
        Buffer.byteLength(frag.text, "utf8") !== expected.bytes ||
        fieldContractSha256(frag.text) !== expected.text_sha256
      ) {
        return "passage_enrichment fragment differs from accepted_fragment";
      }
      if (frag.start_byte < occ.start_byte || frag.end_byte > occ.end_byte) {
        return "passage_enrichment fragment outside verified_occurrence";
      }
      if ((frag.recorded_role ?? null) !== occ.recorded_role) {
        return "passage_enrichment fragment role differs from verified_occurrence";
      }
      if (entry.target.kind === "source_evidence") {
        const rootKey = sourceEvidenceRootKey(entry.target);
        const count = (fragmentsByRoot.get(rootKey) ?? 0) + 1;
        if (count > 1) return "passage_enrichment exceeds one fragment per root";
        fragmentsByRoot.set(rootKey, count);
      }
    }
  }
  return null;
}

/** Deterministic simulator validation of captured `passage_enrichment` against its settled base, request budget, and replayed fit. */
export function verifyPassageEnrichmentReplay(
  capture: PassageEnrichmentCapture,
  request: Pick<ConditionalFieldRecallRequest, "governance"> & Partial<Pick<ConditionalFieldRecallRequest, "budget" | "requested_budget" | "delivery_budget">>,
  requestDigest: string,
  expectedFit?: ExpectedPassageReplayFit
): Readonly<{ readonly valid: true; readonly passage: ReturnType<typeof projectPassageRecallResponse> } | { readonly valid: false; readonly reason: string }> {
  try {
    const { settled_base, allowance, by_entry_key, attempts, settled_surface, representation } = capture;
    if (representation.response_view !== "passage") {
      return { valid: false, reason: "invalid passage_enrichment representation view" };
    }
    const baseMismatch = verifyExpectedSettledBase(capture, request, expectedFit);
    if (baseMismatch !== null) return { valid: false, reason: baseMismatch };
    const { baseResults, usedRowBytes, baseWire } = encodeSettledBaseWire(
      settled_base,
      allowance.max_total_tokens,
      representation.first_recorded_message_only,
      request,
      requestDigest
    );
    if (usedRowBytes !== settled_base.used_row_bytes) {
      return { valid: false, reason: "passage_enrichment settled_base used_row_bytes mismatch" };
    }
    const encodedSettledBytes = Buffer.byteLength(JSON.stringify(baseWire), "utf8");
    if (settled_base.bytes !== encodedSettledBytes) {
      return { valid: false, reason: "passage_enrichment settled_base bytes differ from encoded wire" };
    }
    const basePassage = projectPassageRecallResponse(baseWire);
    const baseJsonBytes = Buffer.byteLength(JSON.stringify(basePassage), "utf8");
    const baseTextBytes = Buffer.byteLength(renderPassageRecallText(basePassage), "utf8");
    if (baseJsonBytes !== settled_base.base_passage_json_bytes || baseTextBytes !== settled_base.base_passage_text_bytes) {
      return { valid: false, reason: "passage_enrichment settled_base passage byte mismatch" };
    }
    const hasEnrichment = Object.keys(by_entry_key).length > 0;
    const expectedRetention = hasEnrichment ? recallRetentionBytes(by_entry_key) : 0;
    if (expectedRetention !== representation.enrichment_retention_bytes) {
      return { valid: false, reason: "passage_enrichment retention_bytes mismatch" };
    }
    const noEnrichPassage = settled_surface === undefined
      ? basePassage
      : applySettledSurfaceProjection(baseWire, settled_surface);
    const noEnrichJsonBytes = Buffer.byteLength(JSON.stringify(noEnrichPassage), "utf8");
    const enrichedPassage = SoulRecallPassageResponseSchema.parse(
      applySettledSurfaceProjection(baseWire, settled_surface, hasEnrichment ? by_entry_key : undefined)
    );
    const finalJson = JSON.stringify(enrichedPassage);
    const finalText = renderPassageRecallText(enrichedPassage);
    const finalJsonBytes = Buffer.byteLength(finalJson, "utf8");
    const finalTextBytes = Buffer.byteLength(finalText, "utf8");
    if (
      finalJsonBytes !== representation.final_passage_json_bytes ||
      finalTextBytes !== representation.final_passage_text_bytes ||
      fieldContractSha256(finalJson) !== representation.final_passage_sha256 ||
      fieldContractSha256(finalText) !== representation.final_passage_text_sha256
    ) {
      return { valid: false, reason: "passage_enrichment final passage content mismatch" };
    }
    if (finalJsonBytes > allowance.max_encoded_bytes || finalTextBytes > allowance.max_encoded_bytes) {
      return { valid: false, reason: "passage_enrichment exceeds max_encoded_bytes" };
    }
    if (hasEnrichment) {
      const fragBytes = Object.values(by_entry_key).reduce(
        (sum, item) => sum + (item.extra_fragments?.reduce((s, f) => s + (f.end_byte - f.start_byte), 0) ?? 0),
        0
      );
      const rowCharge = Math.max(fragBytes, Math.max(0, finalJsonBytes - noEnrichJsonBytes));
      if (rowCharge > Math.max(0, allowance.max_total_tokens - usedRowBytes)) {
        return { valid: false, reason: "passage_enrichment exceeds row budget" };
      }
    }
    const entryError = verifyEnrichmentEntriesAgainstAttempts(settled_base.index, baseResults, by_entry_key, attempts);
    if (entryError !== null) return { valid: false, reason: entryError };
    return { valid: true, passage: enrichedPassage };
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : "passage_enrichment replay verification failed" };
  }
}
