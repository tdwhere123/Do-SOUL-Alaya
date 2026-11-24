import {
  SoulRecallPassageResponseSchema,
  hostOccurrenceIsMessage,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  stableCanonicalStringify,
  type InformationIndex,
  type PassageContinuity,
  type PassageDirectoryAttribution,
  type RecallMemberIndexLine,
  type SoulMemorySearchDegradationReason,
  type SourceScopeClass
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import type { encodeRecallPageResponse } from "./recall-page-encoding.js";
import { deliveryBudgetOf, type RecallPageFit } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { readableSourceWindow, type PassageWorkReporter } from "./passage-match-intervals.js";
import {
  chargePassageBaseFraming,
  chargePassageCaptureFraming,
  commitTrackerFit,
  createPassageBudgetTracker,
  encodePassageBase,
  encodeSettledBaseWire,
  measureCandidateEnrichment
} from "./passage-match-budget.js";
import {
  replayPreparedPassageEnrichment,
  type BoundOccurrenceReader,
  type BoundSourceWindowReader
} from "./passage-match-replay-attempts.js";

type ProjectPassageRecallOptions = NonNullable<Parameters<typeof projectPassageRecallResponse>[1]>;
export type PassageItemEnrichment = NonNullable<ProjectPassageRecallOptions["enrichmentByEntryKey"]>[string];
export type PassageItemEnrichmentFragment = NonNullable<PassageItemEnrichment["extra_fragments"]>[number];

export type PassageProjectionChoice = Readonly<{
  readonly include_directory: boolean;
  readonly include_continuity: boolean;
  readonly include_attribution: boolean;
  readonly delivery_id?: string;
  readonly degradation_reason?: SoulMemorySearchDegradationReason | null;
}>;

type PassageSettledSurface = Readonly<{
  readonly member_index?: readonly RecallMemberIndexLine[];
  readonly continuity_by_label?: Readonly<Record<string, PassageContinuity>>;
  readonly directory_attribution_by_label?: Readonly<Record<string, PassageDirectoryAttribution>>;
  readonly delivery_id?: string;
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
    readonly rejected_inline_read?: true;
  }>;
  readonly open_at?: number;
  readonly tried_caps: readonly number[];
  readonly rejected_reasons: readonly string[];
  readonly accepted_fragment?: Readonly<{
    readonly start_byte: number;
    readonly end_byte: number;
    readonly bytes: number;
    readonly text_sha256: string;
    readonly content_complete?: boolean;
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

/** Refit retained passage enrichment cleanly under the current replay allowance. */
export function refitPassageEnrichment(params: Readonly<{
  readonly enrichment: Readonly<Record<string, PassageItemEnrichment>> | undefined;
  readonly fitted: RecallPageFit;
  readonly request: ConditionalFieldRecallRequest;
  readonly requestDigest: string;
  readonly remainingMemoryBytes: number;
  readonly remainingWork: number;
  readonly onWork?: PassageWorkReporter;
  readonly firstRecordedMessageOnly?: boolean;
}>): Readonly<Record<string, PassageItemEnrichment>> | undefined {
  const { enrichment, fitted, request, requestDigest, remainingMemoryBytes } = params;
  if (request.response_view !== "passage" || enrichment === undefined) return undefined;
  const keys = Object.keys(enrichment);
  if (keys.length === 0) return undefined;
  const work = { remainingWork: params.remainingWork, onWork: params.onWork };
  try {
    const base = encodePassageBase(fitted, request, requestDigest, params.firstRecordedMessageOnly === true, work);
    if (base === undefined) return undefined;
    const tracker = createPassageBudgetTracker({
      maxTotalTokens: base.budget.max_total_tokens,
      maxEncodedBytes: base.budget.max_encoded_bytes,
      baseUsedRowBytes: base.baseUsedRowBytes,
      basePassageJsonBytes: base.basePassageJsonBytes,
      basePassageTextBytes: base.basePassageTextBytes,
      work,
      baseWireBytes: fitted.bytes,
      availableSourceMemory: Math.max(0, remainingMemoryBytes),
      availableRetentionBytes: Math.max(0, remainingMemoryBytes)
    });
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
    if (item.open_at === undefined && !item.extra_fragments?.length) return false;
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

function applySettledSurfaceProjection(
  baseWire: ReturnType<typeof encodeRecallPageResponse>,
  settledSurface: PassageSettledSurface | undefined,
  enrichmentByEntryKey?: Readonly<Record<string, PassageItemEnrichment>>
) {
  const wire = settledSurface === undefined
    ? baseWire
    : {
        ...baseWire,
        ...(settledSurface.delivery_id === undefined ? {} : { delivery_id: settledSurface.delivery_id }),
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
    { ...settled_base, previews: new Map(settled_base.previews) },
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
> & Readonly<{
  readonly first_recorded_message_only?: boolean;
  readonly readBoundOccurrences?: BoundOccurrenceReader;
  readonly readBoundSourceWindow?: BoundSourceWindowReader;
}>;

function stripSemanticDependencies(
  metadata: Readonly<Record<string, RecallSourceMetadata>>
): Readonly<Record<string, Omit<RecallSourceMetadata, "semantic_dependencies">>> {
  return Object.fromEntries(
    Object.entries(metadata).flatMap(([key, value]) => {
      if (value.semantic_dependencies === undefined) return [[key, value] as const];
      const { semantic_dependencies: _deps, ...ordinary } = value;
      return Object.keys(ordinary).length === 0 ? [] : [[key, ordinary] as const];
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
    const pageKeys = new Set([...Object.keys(expectedFit.metadata), ...expectedFit.index.entries.map(indexEntryCacheKey)]);
    if (
      Object.keys(settled_base.metadata).some(key => !pageKeys.has(key)) ||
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

function buildBoundOccurrenceReader(
  request: Partial<Pick<ConditionalFieldRecallRequest, "authorized_scopes" | "readers">>,
  expectedFit?: ExpectedPassageReplayFit
): BoundOccurrenceReader | undefined {
  if (expectedFit?.readBoundOccurrences !== undefined) return expectedFit.readBoundOccurrences;
  const reader = request.readers?.sourceHostInventory;
  if (reader === undefined) return undefined;
  return (target, allowance) => {
    const read = reader({
      workspaceId: target.workspace_id,
      rootId: target.root_id,
      sourceVersion: target.source_version,
      contentDigest: target.content_digest,
      authorizedScopes: (request.authorized_scopes ?? null) as readonly SourceScopeClass[] | null,
      workLimit: allowance.workLimit,
      nativeByteLimit: allowance.nativeByteLimit,
      memoryLimit: allowance.nativeByteLimit
    });
    if (read.status !== "captured" || read.inventory === undefined) return { value: null, nativeWork: read.work };
    const value = read.inventory.occurrences
      .filter(hostOccurrenceIsMessage)
      .map((occ) => ({
        occurrence_id: occ.occurrence_id,
        start_byte: occ.utf8_span[0],
        end_byte: occ.utf8_span[1],
        role: occ.role
      }));
    return { value, nativeWork: read.work };
  };
}

function buildBoundSourceWindowReader(
  request: Partial<Pick<ConditionalFieldRecallRequest, "readers">>,
  expectedFit?: ExpectedPassageReplayFit
): BoundSourceWindowReader | undefined {
  if (expectedFit?.readBoundSourceWindow !== undefined) return expectedFit.readBoundSourceWindow;
  const reader = request.readers?.sourceRoot;
  if (reader === undefined) return undefined;
  return (target, startByte, byteLimit, allowance) => {
    const page = reader({
      purpose: "payload",
      workspaceId: target.workspace_id,
      rootKind: target.root_kind,
      rootId: target.root_id,
      revision: target.source_version,
      digest: target.content_digest,
      evidenceObjectId: target.evidence_object_id,
      offset: startByte,
      byteLimit,
      nativeByteLimit: allowance.nativeByteLimit,
      workLimit: allowance.workLimit
    });
    const value = (!page.unavailable ? readableSourceWindow(page.row, startByte, byteLimit) : undefined) ??
      (page.resourceLimited ? null : undefined);
    return { value, nativeWork: page.nativeWork ?? page.rowsRead };
  };
}

/** Deterministic simulator validation of captured `passage_enrichment` against its settled base, request budget, and replayed fit. */
export function verifyPassageEnrichmentReplay(
  capture: PassageEnrichmentCapture,
  request: Pick<ConditionalFieldRecallRequest, "governance"> & Partial<Pick<ConditionalFieldRecallRequest, "budget" | "requested_budget" | "delivery_budget" | "authorized_scopes" | "readers">>,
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
    const work = { remainingWork: allowance.remaining_work };
    if (!chargePassageBaseFraming(work, settled_base.index.entries.length, settled_base.bytes)) {
      return { valid: false, reason: "passage_enrichment allowance cannot fund base framing work" };
    }
    const { baseResults, usedRowBytes, baseWire } = encodeSettledBaseWire(
      { ...settled_base, previews: new Map(settled_base.previews) },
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
    const boundReader = buildBoundOccurrenceReader(request, expectedFit);
    const boundWindowReader = buildBoundSourceWindowReader(request, expectedFit);
    const tracker = createPassageBudgetTracker({
      maxTotalTokens: allowance.max_total_tokens,
      maxEncodedBytes: allowance.max_encoded_bytes,
      baseUsedRowBytes: usedRowBytes,
      baseWireBytes: settled_base.bytes,
      basePassageJsonBytes: baseJsonBytes,
      basePassageTextBytes: baseTextBytes,
      work,
      availableSourceMemory: Math.max(0, allowance.remaining_memory_bytes - allowance.retention_bytes),
      // Final settlement can release retained source bytes that are not recorded in the capture.
      availableRetentionBytes: Number.MAX_SAFE_INTEGER
    });
    const prepared = replayPreparedPassageEnrichment(
      settled_base.index,
      baseResults,
      attempts,
      { baseWire, tracker },
      boundReader,
      boundWindowReader
    );
    if (typeof prepared === "string") return { valid: false, reason: prepared };
    if (!chargePassageCaptureFraming(tracker, settled_base.index.entries.length, attempts.length)) {
      return { valid: false, reason: "passage_enrichment allowance cannot fund capture framing work" };
    }
    if (!isPassageEnrichmentSubset(by_entry_key, prepared)) {
      return { valid: false, reason: "settled passage_enrichment is not a subset of replayed enrichment" };
    }
    return { valid: true, passage: enrichedPassage };
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : "passage_enrichment replay verification failed" };
  }
}
