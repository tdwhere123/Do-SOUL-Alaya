import {
  SoulRecallPassageResponseSchema,
  indexEntryCacheKey,
  projectPassageRecallResponse,
  renderPassageRecallText,
  stableCanonicalStringify,
  type InformationIndex,
  type PassageContinuity,
  type PassageDirectoryAttribution,
  type RecallMemberIndexLine,
  type SoulMemorySearchDegradationReason
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { fieldContractSha256 } from "../../shared/field-hash.js";
import { recallRetentionBytes } from "./recall-execution-retention.js";
import type { encodeRecallPageResponse } from "./recall-page-encoding.js";
import { deliveryBudgetOf, type PassageFitResources, type RecallPageFit } from "./recall-page-fit.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import { enrichSettledPassagePage, type PassageEnrichmentRequest } from "./passage-match-enrichment.js";
import {
  candidateFramingWork,
  encodePassageBase,
  encodeSettledBaseWire,
  passageBaseFramingWork,
  passageCaptureFramingWork
} from "./passage-match-budget.js";
import {
  MAX_OCCURRENCE_READ_BYTES,
  PASSAGE_SOURCE_READ_FRAMING_WORK,
  UTF8_FORWARD_SNAP_BYTES,
  matchWindowPlan,
  type MatchWindowBounds
} from "./passage-match-intervals.js";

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
    readonly releasable_source_bytes: number;
  }>;
  readonly by_entry_key: Readonly<Record<string, PassageItemEnrichment>>;
  readonly attempts: readonly PassagePageEnrichmentAttempt[];
  /** Work charged from the bound allowance through the final prepared capture. */
  readonly spent_work: number;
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

export type ExpectedPassageReplayFit = RecallPageFit & Readonly<{
  readonly first_recorded_message_only?: boolean;
  readonly remaining_work: number;
  /** Post-ordinary-fit ledger memory, excluding the outstanding retention hold. */
  readonly remaining_memory_bytes: number;
  readonly passage_fit_resources: PassageFitResources;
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
  expectedFit: ExpectedPassageReplayFit
): string | null {
  const { settled_base, allowance, representation } = capture;
  if (!expectedFit.fits || expectedFit.interruption !== undefined || settled_base.result_count !== expectedFit.result_count) {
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

function verifyAllowance(capture: PassageEnrichmentCapture, request: PassageEnrichmentRequest,
  fit: ExpectedPassageReplayFit): string | null {
  const { allowance } = capture;
  const resources = fit.passage_fit_resources;
  const { retention_bytes, releasable_source_bytes, dependency_work, dependency_memory_bytes } = resources;
  if (![allowance.max_total_tokens, allowance.max_encoded_bytes, allowance.remaining_work, allowance.remaining_memory_bytes,
    allowance.retention_bytes, allowance.releasable_source_bytes, retention_bytes, releasable_source_bytes,
    dependency_work, dependency_memory_bytes, fit.remaining_work, fit.remaining_memory_bytes].every(isNonNegSafeInt)) {
    return "passage_enrichment allowance contains invalid numeric values";
  }
  const budget = deliveryBudgetOf(request);
  if (allowance.max_total_tokens !== budget.max_total_tokens || allowance.max_encoded_bytes !== budget.max_encoded_bytes) {
    return "passage_enrichment allowance differs from request delivery_budget";
  }
  const remainingMemory = fit.remaining_memory_bytes - dependency_memory_bytes + retention_bytes;
  if (dependency_memory_bytes > fit.remaining_memory_bytes ||
    allowance.remaining_work !== fit.remaining_work - dependency_work ||
    allowance.remaining_memory_bytes !== remainingMemory ||
    allowance.retention_bytes !== retention_bytes || allowance.releasable_source_bytes !== releasable_source_bytes ||
    allowance.remaining_work > request.budget.work_units ||
    !Number.isSafeInteger(remainingMemory + releasable_source_bytes) ||
    remainingMemory + releasable_source_bytes > request.budget.memory_bytes) {
    return "passage_enrichment allowance differs from replayed fit ledger";
  }
  return null;
}

function validAttemptEvidence(attempt: PassagePageEnrichmentAttempt): boolean {
  const { match, base_span: span, verified_occurrence: occurrence,
    read_window: window, open_at: openAt, accepted_fragment: fragment } = attempt;
  if (typeof attempt.entry_key !== "string" || typeof attempt.root_id !== "string" ||
    ![match.start_byte, match.end_byte, span.content_start, span.content_end].every(isNonNegSafeInt) ||
    match.end_byte <= match.start_byte || span.content_end < span.content_start ||
    !Array.isArray(attempt.tried_caps) || !attempt.tried_caps.every(isNonNegSafeInt) ||
    !Array.isArray(attempt.rejected_reasons) || !attempt.rejected_reasons.every(reason => typeof reason === "string") ||
    (openAt !== undefined && !isNonNegSafeInt(openAt))) return false;
  if (occurrence !== undefined && (!isNonNegSafeInt(occurrence.start_byte) || !isNonNegSafeInt(occurrence.end_byte) ||
    occurrence.end_byte <= occurrence.start_byte || typeof occurrence.occurrence_id !== "string" ||
    (occurrence.recorded_role !== null && typeof occurrence.recorded_role !== "string"))) return false;
  if (window === undefined) return openAt === undefined && fragment === undefined;
  if (occurrence === undefined || ![window.content_start, window.content_end, window.bytes_read].every(isNonNegSafeInt) ||
    window.bytes_read === 0 || window.bytes_read > MAX_OCCURRENCE_READ_BYTES ||
    window.content_end - window.content_start !== window.bytes_read ||
    (window.rejected_inline_read !== undefined && window.rejected_inline_read !== true) ||
    (openAt !== undefined && (openAt < window.content_start || openAt >= window.content_end))) return false;
  return fragment === undefined || (openAt !== undefined &&
    [fragment.start_byte, fragment.end_byte, fragment.bytes].every(isNonNegSafeInt) &&
    typeof fragment.text_sha256 === "string" &&
    (fragment.content_complete === undefined || fragment.content_complete === true) &&
    fragment.bytes > 0 && fragment.end_byte - fragment.start_byte === fragment.bytes &&
    fragment.start_byte >= window.content_start && fragment.end_byte <= window.content_end &&
    fragment.start_byte <= openAt && openAt < fragment.end_byte);
}

/** Use the producer's actual read plan to check the claimed window without hydrating it. */
function canReadClaimedWindow(attempt: PassagePageEnrichmentAttempt, bounds: MatchWindowBounds): boolean {
  const window = attempt.read_window;
  if (window === undefined) return true;
  const plan = matchWindowPlan(bounds);
  const start = window.content_start;
  const atStart = start >= plan.start && start <= plan.start + UTF8_FORWARD_SNAP_BYTES;
  const atRetry = start >= bounds.overlapStart && start <= bounds.overlapStart + UTF8_FORWARD_SNAP_BYTES;
  return (atStart || atRetry) && start < bounds.overlapEnd &&
    window.bytes_read <= Math.min(plan.maxBytes, bounds.occUnreadEnd - start) &&
    (attempt.open_at === undefined || (attempt.tried_caps.length > 0) === bounds.wantInlineFragment);
}

/** Count only costs implied by the claims before the producer performs any reads. */
function minimumReplayWork(capture: PassageEnrichmentCapture): number {
  const { settled_base: base, attempts } = capture;
  const rows = base.index.entries.length;
  let readWork = 0;
  let fragmentBytes = 0;
  for (const attempt of attempts) {
    if (attempt.read_window !== undefined) readWork += PASSAGE_SOURCE_READ_FRAMING_WORK + 1;
    fragmentBytes += attempt.accepted_fragment?.bytes ?? 0;
  }
  const firstOpen = attempts.find(attempt => attempt.open_at !== undefined);
  const captureWork = passageCaptureFramingWork({
    baseWireBytes: base.bytes,
    basePassageJsonBytes: firstOpen === undefined ? base.base_passage_json_bytes : fragmentBytes,
    basePassageTextBytes: firstOpen === undefined ? base.base_passage_text_bytes : 0,
    retainedEnrichmentBytes: fragmentBytes
  }, rows, attempts.length);
  let work = passageBaseFramingWork(rows, base.bytes) + captureWork + readWork;
  if (firstOpen !== undefined) {
    const initial = { baseWireBytes: base.bytes, basePassageJsonBytes: base.base_passage_json_bytes,
      basePassageTextBytes: base.base_passage_text_bytes };
    work += 1 + candidateFramingWork(initial, rows, 0);
    if (firstOpen.accepted_fragment !== undefined) {
      work += candidateFramingWork(initial, rows, firstOpen.accepted_fragment.bytes);
    }
  }
  return work;
}

function verifySettledProjection(capture: PassageEnrichmentCapture, base: NonNullable<ReturnType<typeof encodePassageBase>>) {
  const { settled_base, allowance, by_entry_key, settled_surface, representation } = capture;
  const { baseWire, baseUsedRowBytes, basePassageJsonBytes, basePassageTextBytes } = base;
  if (baseUsedRowBytes !== settled_base.used_row_bytes ||
    Buffer.byteLength(JSON.stringify(baseWire), "utf8") !== settled_base.bytes ||
    basePassageJsonBytes !== settled_base.base_passage_json_bytes ||
    basePassageTextBytes !== settled_base.base_passage_text_bytes) {
    return "passage_enrichment settled_base differs from encoded wire";
  }
  const hasEnrichment = Object.keys(by_entry_key).length > 0;
  if ((hasEnrichment ? recallRetentionBytes(by_entry_key) : 0) !== representation.enrichment_retention_bytes) {
    return "passage_enrichment retention_bytes mismatch";
  }
  const passage = SoulRecallPassageResponseSchema.parse(applySettledSurfaceProjection(baseWire, settled_surface, by_entry_key));
  const json = JSON.stringify(passage), rendered = renderPassageRecallText(passage);
  const jsonBytes = Buffer.byteLength(json, "utf8"), textBytes = Buffer.byteLength(rendered, "utf8");
  if (jsonBytes !== representation.final_passage_json_bytes || textBytes !== representation.final_passage_text_bytes ||
    fieldContractSha256(json) !== representation.final_passage_sha256 || fieldContractSha256(rendered) !== representation.final_passage_text_sha256) {
    return "passage_enrichment final passage content mismatch";
  }
  if (jsonBytes > allowance.max_encoded_bytes || textBytes > allowance.max_encoded_bytes) {
    return "passage_enrichment exceeds max_encoded_bytes";
  }
  if (hasEnrichment) {
    const noEnrichJsonBytes = settled_surface === undefined ? basePassageJsonBytes
      : Buffer.byteLength(JSON.stringify(applySettledSurfaceProjection(baseWire, settled_surface)), "utf8");
    const fragBytes = Object.values(by_entry_key).reduce(
      (sum, item) => sum + (item.extra_fragments?.reduce((s, f) => s + (f.end_byte - f.start_byte), 0) ?? 0), 0);
    if (Math.max(fragBytes, jsonBytes - noEnrichJsonBytes) > Math.max(0, allowance.max_total_tokens - baseUsedRowBytes)) {
      return "passage_enrichment exceeds row budget";
    }
  }
  return passage;
}

/** Validate the captured settlement and replay prepared enrichment through its live producer. */
export function verifyPassageEnrichmentReplay(
  capture: PassageEnrichmentCapture,
  request: PassageEnrichmentRequest,
  requestDigest: string,
  expectedFit: ExpectedPassageReplayFit
): Readonly<{ readonly valid: true; readonly passage: ReturnType<typeof projectPassageRecallResponse> } |
  { readonly valid: false; readonly reason: string }> {
  try {
    const { settled_base, allowance, by_entry_key, attempts, representation } = capture;
    if (representation.response_view !== "passage" || by_entry_key === null || typeof by_entry_key !== "object" ||
      Array.isArray(by_entry_key) || !Array.isArray(settled_base.previews) ||
      ![settled_base.bytes, settled_base.result_count, settled_base.used_row_bytes, settled_base.base_passage_json_bytes,
        settled_base.base_passage_text_bytes, representation.final_passage_json_bytes, representation.final_passage_text_bytes,
        representation.enrichment_retention_bytes].every(isNonNegSafeInt) ||
      !Array.isArray(attempts) || attempts.length > expectedFit.index.entries.length || !attempts.every(validAttemptEvidence)) {
      return { valid: false, reason: "invalid passage_enrichment evidence" };
    }
    const mismatch = verifyAllowance(capture, request, expectedFit) ?? verifyExpectedSettledBase(capture, expectedFit);
    if (mismatch !== null) return { valid: false, reason: mismatch };
    if (!isNonNegSafeInt(capture.spent_work) || capture.spent_work > allowance.remaining_work ||
      capture.spent_work < minimumReplayWork(capture)) {
      return { valid: false, reason: "passage_enrichment allowance cannot fund base, attempt and capture framing work" };
    }
    if (typeof request.readers.sourceHostInventory !== "function" || typeof request.readers.sourceRoot !== "function" ||
      request.authorized_scopes === undefined || typeof request.workspace_id !== "string" || request.workspace_id.length === 0) {
      return { valid: false, reason: "passage_enrichment requires bound inventory and source readers" };
    }
    const fitted = { ...expectedFit, metadata: settled_base.metadata, bytes: settled_base.bytes };
    const firstRecordedMessageOnly = representation.first_recorded_message_only;
    const base = encodePassageBase(fitted, request, requestDigest, firstRecordedMessageOnly, { remainingWork: allowance.remaining_work });
    if (base === undefined) return { valid: false, reason: "passage_enrichment base framing unavailable" };
    const passage = verifySettledProjection(capture, base);
    if (typeof passage === "string") return { valid: false, reason: passage };
    const claimed = new Map(attempts.map(attempt => [attempt.entry_key, attempt]));
    const expected = enrichSettledPassagePage({
      fitted, request, requestDigest, firstRecordedMessageOnly, observeCapture: true,
      remainingWork: allowance.remaining_work, remainingMemoryBytes: allowance.remaining_memory_bytes,
      retentionBytes: allowance.retention_bytes, releasableSourceBytes: allowance.releasable_source_bytes,
      admitSourceRead: (key, bounds) => {
        const attempt = claimed.get(key);
        return attempt === undefined || canReadClaimedWindow(attempt, bounds);
      }
    });
    if (expected.capture === undefined || stableCanonicalStringify(attempts) !== stableCanonicalStringify(expected.capture.attempts)) {
      return { valid: false, reason: "passage_enrichment attempts differ from producer replay" };
    }
    if (capture.spent_work !== expected.capture.spent_work) {
      return { valid: false, reason: "passage_enrichment work differs from producer replay" };
    }
    if (!isPassageEnrichmentSubset(by_entry_key, expected.enrichmentByEntryKey)) {
      return { valid: false, reason: "settled passage_enrichment is not a subset of replayed enrichment" };
    }
    return { valid: true, passage };
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : "passage_enrichment replay verification failed" };
  }
}
