import {
  DEFAULT_RECALL_REQUEST_ALLOWANCE,
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservations,
  bindCallerTaskEvidence,
  bindCallerTaskEvidenceEdges,
  computeExposureSlicePin,
  issuePublicSpansForSlice,
  measureRecallResidentBytes,
  parsePinnedPublicSpanPin,
  prepareVerifiedEdgeCatalogIndex,
  resolveDeliveredFragmentAttribution,
  type SourceTargetOpenPort
} from "@do-soul/alaya-core";
import {
  AlayaError,
  ObservationInstantStringSchema,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  type CallerObservationProposal,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type HostSpanCatalog,
  type ObservationAdmissionResult,
  type ProjectPassageRecallOptions,
  type RecallTaskEvidenceContext,
  type SourceOpenTarget,
  type SoulMemorySearchRequest,
  type SoulMemorySearchResponseWire,
  type SoulOpenPointerResponse
} from "@do-soul/alaya-protocol";
import type { DeliveredByteSpan, RecallDeliveryLabelStore } from "./recall-delivery-label-store.js";
import {
  collectRequestedSpans,
  deliveredSliceInterval,
  ensureExplicitEdgeSupportCatalogs,
  loadExposureCatalog,
  prevalidateAllSubmittedEdges,
  toObservationInput,
  verifyCallerCoverage,
  verifyCallerObservationCatalogs
} from "./recall-task-evidence-catalogs.js";

const DEFAULT_MAX_PROPOSAL_SOURCE_BYTES = 262_144;
const PROPOSAL_WORK_UNITS_BUDGET = 50_000;
const SQLITE_CHUNK_READ_FLOOR_BYTES = 16_384;

export type ResolvedDaemonTaskEvidence = Readonly<{
  readonly taskEvidence: RecallTaskEvidenceContext;
  readonly policyMaxSourceBytes?: number;
  readonly nativeBytesRead: number;
  readonly workUnitsSpent: number;
  readonly memoryBytesSpent: number;
  readonly retainedMemoryBytes: number;
}>;

/** Builds the session-scoped delivery key matching context-usage scope rules. */
export function recallSessionScopeKey(context: Readonly<{
  readonly agentTarget: string;
  readonly runId?: string | null;
  readonly sessionId: string;
}>): string {
  const effectiveRunId = context.runId ?? (context.sessionId.startsWith("tools-cli-") ? null : context.sessionId);
  return JSON.stringify([context.agentTarget, effectiveRunId]);
}

/** Projects opt-in span handles and attribution for the exact delivered text. */
export function buildPassageSpanOptions(workspaceId: string): Pick<ProjectPassageRecallOptions,
  "issueFragmentSpans" | "resolveFragmentAttribution"> {
  return {
    resolveFragmentAttribution: resolveDeliveredFragmentAttribution,
    issueFragmentSpans: (fragment, sourcePin, meter) => {
      if (sourcePin === undefined) return [];
      return issuePublicSpansForSlice({
        workspaceId, rootId: sourcePin.root_id, sourceVersion: sourcePin.source_version,
        contentDigest: sourcePin.content_digest, startByte: fragment.start_byte, endByte: fragment.end_byte, text: fragment.text
      }, meter);
    }
  };
}

/** Attaches PublicIssuedSpan handles onto full-view source_evidence wire results when requested. */
export function attachWireIssuedSpans(
  wire: SoulMemorySearchResponseWire, workspaceId: string, meter: SourceSemanticResourceLedger
): SoulMemorySearchResponseWire {
  meter.charge(1 + wire.results.length, 128 + wire.results.length * 160, "recall full issued-span rows");
  return {
    ...wire,
    results: wire.results.map((row) => {
      if (row.target.kind !== "source_evidence" || row.payload_available !== true) return row;
      const span = row.target.span;
      if (span === undefined || span.content_end <= span.content_start) return row;
      const bytes = span.content_end - span.content_start;
      if (bytes < row.content_preview.length || bytes > row.content_preview.length * 3) return row;
      meter.charge(Math.ceil(row.content_preview.length / 1024), 0, "recall issued-span row UTF-8 length");
      if (Buffer.byteLength(row.content_preview, "utf8") !== bytes) return row;
      return {
        ...row,
        issued_spans: issuePublicSpansForSlice({
          workspaceId, rootId: row.target.root_id, sourceVersion: row.target.source_version,
          contentDigest: row.target.content_digest, startByte: span.content_start, endByte: span.content_end, text: row.content_preview
        }, meter)
      };
    })
  };
}

/** Attaches opt-in span handles and attribution to full-view source slices. */
export function attachOpenPointerIssuedSpans(response: SoulOpenPointerResponse, workspaceId: string): SoulOpenPointerResponse {
  if (response.object_kind !== "source_evidence") return response;
  const adjacent = response.adjacent_context?.map((adj) => withOpenedSliceMetadata(workspaceId, adj.target, adj));
  return {
    ...response,
    content: withOpenedSliceMetadata(workspaceId, response.target, response.content),
    ...(adjacent === undefined ? {} : { adjacent_context: adjacent })
  };
}

function withOpenedSliceMetadata<T extends Pick<SoulOpenPointerResponse["content"], "span" | "content" | "recorded_role">>(
  workspaceId: string,
  target: SoulOpenPointerResponse["target"],
  slice: T
): T {
  const { span, content: text } = slice;
  if (target?.kind !== "source_evidence" || span === undefined || text === null) return slice;
  if (span.content_end <= span.content_start || Buffer.byteLength(text, "utf8") !== span.content_end - span.content_start) return slice;
  const issued_spans = issuePublicSpansForSlice({
    workspaceId, rootId: target.root_id, sourceVersion: target.source_version,
    contentDigest: target.content_digest, startByte: span.content_start, endByte: span.content_end, text
  });
  const attribution = resolveDeliveredFragmentAttribution(text, span.content_start);
  return {
    ...slice, issued_spans, ...attribution,
    ...(slice.recorded_role === undefined ? {} : { recorded_role: slice.recorded_role })
  };
}

function callerTaskBindOptions(input: Readonly<{ request: SoulMemorySearchRequest; now: () => string }>) {
  const continuationClock = typeof input.request.continuation === "object" && input.request.continuation !== null
    ? input.request.continuation.interpretation_clock
    : undefined;
  const interpretationClock = input.request.source_observed_at
    ?? continuationClock
    ?? input.request.interpretation_proposal?.question_time?.interpretation_clock
    ?? input.now();
  const questionTime = input.request.query_coordinates?.question_time
    ?? input.request.interpretation_proposal?.question_time;
  return {
    queryText: input.request.query,
    ...(questionTime === undefined ? {} : { questionTime }),
    interpretationClock
  };
}

/** Resolves caller observation/equality/difference proposals against SQLite in trusted workspace+session scope with storage-metered accounting. */
export async function resolveDaemonCallerTaskEvidence(input: Readonly<{
  readonly request: SoulMemorySearchRequest;
  readonly workspaceId: string;
  readonly sessionKey?: string;
  readonly now: () => string;
  readonly fieldSource?: SourceTargetOpenPort;
  readonly deliveryLabelStore?: RecallDeliveryLabelStore;
}>): Promise<ResolvedDaemonTaskEvidence | undefined> {
  const caller = input.request.task_evidence;
  if (caller === undefined) return undefined;
  const bindOptions = callerTaskBindOptions(input);
  const obsProposals = caller.observation_proposals ?? [];
  const eqProposals = caller.equality_proposals ?? [];
  const diffProposals = caller.difference_proposals ?? [];
  const hasAbbreviatedProposals = obsProposals.length + eqProposals.length + diffProposals.length > 0;
  const needsCatalogs = hasAbbreviatedProposals || (caller.observations?.length ?? 0) > 0;
  const maxSourceBytes = caller.max_source_bytes ?? DEFAULT_MAX_PROPOSAL_SOURCE_BYTES;
  const meter = new SourceSemanticResourceLedger({
    work_units: Math.min(PROPOSAL_WORK_UNITS_BUDGET, DEFAULT_RECALL_REQUEST_ALLOWANCE.work_units),
    memory_bytes: Math.min(Math.max(524_288, maxSourceBytes * 16), DEFAULT_RECALL_REQUEST_ALLOWANCE.memory_bytes)
  });
  let nativeBytesRead = 0;
  let sliceBytesRead = 0;
  const retainBoundEvidence = (taskEvidence: RecallTaskEvidenceContext, policyMaxSourceBytes?: number): ResolvedDaemonTaskEvidence => {
    let retainedMemoryBytes = measureRecallResidentBytes(taskEvidence, meter);
    try {
      const coverage = verifyCallerCoverage({
        handles: caller.caller_coverage, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
        store: input.deliveryLabelStore, meter
      });
      if (coverage.length > 0) {
        retainedMemoryBytes += measureRecallResidentBytes({ caller_coverage: coverage }, meter);
        taskEvidence = { ...taskEvidence, caller_coverage: coverage };
      }
    } catch (error) {
      // Coverage is optional. A depleted validation allowance cannot turn a
      // usable evidence request into a refusal or grant unverified coverage.
      if (!(error instanceof SourceSemanticResourceExhausted)) throw error;
    }
    // Only the admitted evidence crosses into Core. Catalog buffers, loaded
    // slices, and proposal indexes have no consumer after this boundary.
    return { taskEvidence, nativeBytesRead, workUnitsSpent: meter.spentWork,
      memoryBytesSpent: meter.spentBytes, retainedMemoryBytes,
      ...(policyMaxSourceBytes === undefined ? {} : { policyMaxSourceBytes }) };
  };
  const accountSliceAndStorage = {
    reserveSliceBytes(bytes: number, contextLabel: string): void {
      if (sliceBytesRead + bytes > maxSourceBytes) {
        throw new AlayaError("RESOURCE_EXHAUSTED", `task_evidence proposal slice reads (${sliceBytesRead + bytes}B) exceed max_source_bytes (${maxSourceBytes}B) at ${contextLabel}`);
      }
      sliceBytesRead += bytes;
    },
    currentStorageAllowance(requestedBytes: number) {
      const nativeCap = caller.max_source_bytes === undefined
        ? meter.bytes
        : Math.min(meter.bytes, Math.max(SQLITE_CHUNK_READ_FLOOR_BYTES, (caller.max_source_bytes - nativeBytesRead) + SQLITE_CHUNK_READ_FLOOR_BYTES));
      if (caller.max_source_bytes !== undefined && requestedBytes > caller.max_source_bytes) {
        return { workLimit: meter.work, nativeByteLimit: 0 };
      }
      return { workLimit: meter.work, nativeByteLimit: Math.max(0, nativeCap) };
    },
    onStorageRead(read: Readonly<{ nativeVisits: number; bytesRead: number }>): void {
      nativeBytesRead += read.bytesRead;
      meter.charge(Math.max(1, read.nativeVisits), read.bytesRead, "proposal sqlite read");
    }
  };

  try {
    if (!needsCatalogs) {
      const taskEvidence = bindCallerTaskEvidence(caller, { ...bindOptions, meter });
      return retainBoundEvidence(taskEvidence, caller.max_source_bytes);
    }
    if (input.fieldSource === undefined) {
      throw new AlayaError("UNAVAILABLE", "Source target reader is not available to resolve task_evidence proposals.");
    }
    const catalogsBySliceKey = new Map<string, HostSpanCatalog>();
    const catalogByPin = new Map<string, HostSpanCatalog>();
    const requestedByPin = collectRequestedSpans(caller, meter);
    const catalogAccess = {
      reader: input.fieldSource, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
      deliveryLabelStore: input.deliveryLabelStore, cache: catalogsBySliceKey, catalogByPin,
      meter, account: accountSliceAndStorage, requestedByPin
    };
    const groupedProposals = new Map<string, { catalog: HostSpanCatalog; items: Array<{ index: number; proposal: CallerObservationProposal }> }>();
    for (let index = 0; index < obsProposals.length; index += 1) {
      const proposal = obsProposals[index]!;
      const resolved = resolveVerifiedProposalSlice(proposal, input.workspaceId, input.sessionKey, input.deliveryLabelStore);
      const { key, catalog } = await loadExposureCatalog({
        ...catalogAccess, sourceTarget: resolved.sourceTarget,
        asOf: resolved.asOf, sliceRange: resolved.sliceRange, deliverySlot: resolved.deliverySlot,
        observationId: proposal.observation_id, requestedSpanIds: requestedByPin.get(resolved.pin16) ?? new Set([proposal.mention_span_id])
      });
      catalogByPin.set(resolved.pin16, catalog);
      let group = groupedProposals.get(key);
      if (group === undefined) {
        group = { catalog, items: [] };
        groupedProposals.set(key, group);
      }
      group.items.push({ index, proposal });
    }
    const effectiveTempKind = caller.contract.temporal_requirement?.kind
      ?? (bindOptions.questionTime !== undefined ? "within_window" : "any");
    const objectiveAsOfIso = caller.contract.objective.as_of_iso
      ?? (caller.contract.objective.kind === "latest" && ObservationInstantStringSchema.safeParse(bindOptions.interpretationClock).success
        ? bindOptions.interpretationClock : undefined);
    const resolvedObservationAdmissions: ObservationAdmissionResult[] = new Array(obsProposals.length);
    for (const group of groupedProposals.values()) {
      const candidates = group.items.map(({ proposal }) => toObservationInput(group.catalog, proposal, caller.contract.task_revision));
      const batch = admitGroundedObservations(group.catalog, candidates, {
        meter,
        host_question: { text: bindOptions.queryText, contract: caller.contract },
        verify_proposal_operands: true,
        ...(caller.contract.identity_sort === undefined ? {} : { identity_sort: caller.contract.identity_sort }),
        ...(caller.contract.target_subject === undefined ? {} : { target_subject: caller.contract.target_subject }),
        ...(caller.contract.premise_goals === undefined ? {} : { premise_goals: caller.contract.premise_goals }),
        ...(objectiveAsOfIso === undefined ? {} : { objective_as_of_iso: objectiveAsOfIso }),
        temporal_requirement_kind: effectiveTempKind
      });
      for (let i = 0; i < batch.results.length; i += 1) {
        resolvedObservationAdmissions[group.items[i]!.index] = batch.results[i]!;
      }
    }
    const { observations, legacyExposures } = await verifyCallerObservationCatalogs({
      ...catalogAccess, observations: caller.observations ?? [], requirePinnedHandles: hasAbbreviatedProposals,
      asOf: bindOptions.interpretationClock, remainingSourceBytes: () => maxSourceBytes - sliceBytesRead
    });
    const { equality_edges, difference_edges, ...observationRequest } = caller;
    const hostExposures = [...[...catalogsBySliceKey.values()].map((catalog) => catalog.exposure), ...legacyExposures];
    const admission = bindCallerTaskEvidence({ ...observationRequest, observations }, {
      ...bindOptions, resolvedObservationAdmissions, hostExposures, requireHostExposures: true, meter
    });
    const allObservations = admission.observations;
    const rejectedObservationIds = new Set(admission.rejected_observation_proposals?.map((row) => row.observation_id));
    const submittedObsIdSet = new Set([
      ...observations.map((o) => o.observation_id),
      ...obsProposals.map((o) => o.observation_id)
    ]);
    await prevalidateAllSubmittedEdges({
      ...catalogAccess, eqProposals, diffProposals, submittedObsIdSet
    });
    const activeEqProposals = eqProposals.filter(
      (edge) => !rejectedObservationIds.has(edge.left_observation_id) && !rejectedObservationIds.has(edge.right_observation_id)
    );
    const activeDiffProposals = diffProposals.filter(
      (edge) => !rejectedObservationIds.has(edge.left_observation_id) && !rejectedObservationIds.has(edge.right_observation_id)
    );
    await ensureExplicitEdgeSupportCatalogs({
      ...catalogAccess, eqProposals: activeEqProposals, diffProposals: activeDiffProposals, allObservations
    });
    const catalogs = [...catalogsBySliceKey.values()];
    const catalogIndex = activeEqProposals.length + activeDiffProposals.length > 0
      ? prepareVerifiedEdgeCatalogIndex(allObservations, catalogs, meter)
      : undefined;
    const resolvedEqualityEdges: GroundedEqualityEdge[] = activeEqProposals.map((edge) =>
      admitGroundedEqualityEdge(edge, allObservations, catalogs, { meter, catalogIndex })
    );
    const resolvedDifferenceEdges: GroundedDifferenceEdge[] = activeDiffProposals.map((edge) =>
      admitGroundedDifferenceEdge(edge, allObservations, catalogs, { meter, catalogIndex })
    );
    const bound = bindCallerTaskEvidenceEdges(
      admission,
      equality_edges === undefined && eqProposals.length === 0 ? undefined : [...(equality_edges ?? []), ...resolvedEqualityEdges],
      difference_edges === undefined && diffProposals.length === 0 ? undefined : [...(difference_edges ?? []), ...resolvedDifferenceEdges],
      meter
    );
    if (caller.max_source_bytes === undefined) {
      return retainBoundEvidence(bound);
    }
    const debitedBytes = Math.max(sliceBytesRead, nativeBytesRead);
    const remainingSourceBytes = caller.max_source_bytes - debitedBytes;
    if (remainingSourceBytes <= 0) {
      throw new AlayaError("RESOURCE_EXHAUSTED", `task_evidence proposal SQLite reads (${debitedBytes}B) exhausted max_source_bytes (${caller.max_source_bytes}B) before recall delivery`);
    }
    return retainBoundEvidence({ ...bound, max_source_bytes: remainingSourceBytes }, remainingSourceBytes);
  } catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) {
      throw new AlayaError("RESOURCE_EXHAUSTED", `task_evidence proposal resolution exhausted resource budget (${error.phase})`, { cause: error });
    }
    throw error;
  }
}

function resolveVerifiedProposalSlice(
  proposal: CallerObservationProposal,
  workspaceId: string,
  sessionKey: string | undefined,
  deliveryLabelStore?: RecallDeliveryLabelStore
): Readonly<{ pin16: string; sourceTarget: SourceOpenTarget; asOf: string; sliceRange: DeliveredByteSpan; deliverySlot?: { delivery_id: string; label: string } }> {
  const expectedPin = requireMatchingProposalSpanPin(proposal);
  const explicitRange = proposal.exposure_start_byte !== undefined && proposal.exposure_end_byte !== undefined
    ? { startByte: proposal.exposure_start_byte, endByte: proposal.exposure_end_byte } : undefined;
  let sourceTarget: SourceOpenTarget;
  let asOf: string;
  let deliveredSlices: readonly DeliveredByteSpan[];
  let deliverySlot: { delivery_id: string; label: string } | undefined;

  if (proposal.delivery_id !== undefined && proposal.label !== undefined) {
    const resolved = deliveryLabelStore?.resolve(workspaceId, proposal.delivery_id, proposal.label, sessionKey) ?? ({ status: "delivery_not_found" } as const);
    if (resolved.status === "delivery_not_found") throw new AlayaError("NOT_FOUND", `Recall delivery not found or expired in current session: ${proposal.delivery_id}`);
    if (resolved.status === "label_not_found") throw new AlayaError("NOT_FOUND", `Recall label not found in delivery ${proposal.delivery_id}: ${proposal.label}`);
    sourceTarget = resolved.sourceTarget;
    asOf = resolved.asOf;
    deliveredSlices = resolved.deliveredSlices;
    deliverySlot = { delivery_id: proposal.delivery_id, label: proposal.label };
  } else {
    sourceTarget = proposal.source_target!;
    const targetEntry = deliveryLabelStore?.resolveTargetSlices(workspaceId, sourceTarget, sessionKey);
    if (targetEntry === undefined) {
      throw new AlayaError("VALIDATION", `Observation proposal ${proposal.observation_id} cites a source_target with no delivered slice in this session`);
    }
    asOf = targetEntry.asOf;
    deliveredSlices = targetEntry.deliveredSlices;
  }

  const matchingSlice = deliveredSlices.find((slice) => {
    if (explicitRange !== undefined && (slice.startByte !== explicitRange.startByte || slice.endByte !== explicitRange.endByte)) {
      return false;
    }
    const pin = computeExposureSlicePin(deliveredSliceInterval(workspaceId, sourceTarget, slice));
    return pin === expectedPin;
  });
  if (matchingSlice === undefined) {
    throw new AlayaError(
      "VALIDATION",
      `Observation proposal ${proposal.observation_id} span_id ${proposal.mention_span_id} does not match any delivered slice for ${deliverySlot !== undefined ? `${deliverySlot.delivery_id}:${deliverySlot.label}` : sourceTarget.root_id}`
    );
  }
  return { pin16: expectedPin, sourceTarget, asOf, sliceRange: matchingSlice, ...(deliverySlot === undefined ? {} : { deliverySlot }) };
}

function requireMatchingProposalSpanPin(proposal: CallerObservationProposal): string {
  const mentionPin = parsePinnedPublicSpanPin(proposal.mention_span_id);
  if (mentionPin === undefined) {
    throw new AlayaError("VALIDATION", `Observation proposal ${proposal.observation_id} must cite a server-issued pinned span_id (got ${proposal.mention_span_id})`);
  }
  for (const supportId of proposal.supporting_span_ids ?? []) {
    if (parsePinnedPublicSpanPin(supportId) !== mentionPin) {
      throw new AlayaError("VALIDATION", `Observation proposal ${proposal.observation_id} supporting_span_id ${supportId} does not belong to the same issued slice as ${proposal.mention_span_id}`);
    }
  }
  if (proposal.temporal_reading.kind === "interval" && parsePinnedPublicSpanPin(proposal.temporal_reading.time_span_id) !== mentionPin) {
    throw new AlayaError("VALIDATION", `Observation proposal ${proposal.observation_id} time_span_id ${proposal.temporal_reading.time_span_id} does not belong to the same issued slice as ${proposal.mention_span_id}`);
  }
  return mentionPin;
}
