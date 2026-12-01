import {
  admitGroundedDifferenceEdge,
  admitGroundedEqualityEdge,
  admitGroundedObservations,
  bindCallerTaskEvidence,
  computeExposureSlicePin,
  issueHostSpanCatalog,
  issuePublicSpansForSlice,
  openWorkspaceSourceTarget,
  parsePinnedPublicSpanPin,
  prepareVerifiedEdgeCatalogIndex,
  type SourceTargetOpenPort
} from "@do-soul/alaya-core";
import {
  AlayaError,
  SourceSemanticResourceExhausted,
  SourceSemanticResourceLedger,
  canonicalJson,
  type CallerObservationProposal,
  type FragmentSpanIssuer,
  type GroundedDifferenceEdge,
  type GroundedEqualityEdge,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type RecallTaskEvidenceContext,
  type SourceExposureDescriptor,
  type SourceOpenTarget,
  type SoulMemorySearchRequest,
  type SoulMemorySearchResponseWire,
  type SoulOpenPointerResponse
} from "@do-soul/alaya-protocol";
import type { DeliveredByteSpan, RecallDeliveryLabelStore } from "./recall-delivery-label-store.js";

const DEFAULT_MAX_PROPOSAL_SOURCE_BYTES = 262_144;
const PROPOSAL_WORK_UNITS_BUDGET = 50_000;
const SQLITE_CHUNK_READ_FLOOR_BYTES = 16_384;

export type ResolvedDaemonTaskEvidence = Readonly<{
  readonly taskEvidence: RecallTaskEvidenceContext;
  readonly policyMaxSourceBytes?: number;
  readonly nativeBytesRead: number;
  readonly workUnitsSpent: number;
  readonly memoryBytesSpent: number;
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

/** Builds a fragment-level PublicIssuedSpan issuer bound to each item's real source pin. */
export function buildPassageSpanIssuer(workspaceId: string): FragmentSpanIssuer {
  return (fragment, sourcePin) => {
    if (sourcePin === undefined) return [];
    return issuePublicSpansForSlice({
      workspaceId, rootId: sourcePin.root_id, sourceVersion: sourcePin.source_version,
      contentDigest: sourcePin.content_digest, startByte: fragment.start_byte, endByte: fragment.end_byte, text: fragment.text
    });
  };
}

/** Attaches PublicIssuedSpan handles onto full-view source_evidence wire results when requested. */
export function attachWireIssuedSpans(wire: SoulMemorySearchResponseWire, workspaceId: string): SoulMemorySearchResponseWire {
  return {
    ...wire,
    results: wire.results.map((row) => {
      if (row.target.kind !== "source_evidence" || row.payload_available !== true) return row;
      const span = row.target.span;
      if (span === undefined || span.content_end <= span.content_start) return row;
      if (Buffer.byteLength(row.content_preview, "utf8") !== span.content_end - span.content_start) return row;
      return {
        ...row,
        issued_spans: issuePublicSpansForSlice({
          workspaceId, rootId: row.target.root_id, sourceVersion: row.target.source_version,
          contentDigest: row.target.content_digest, startByte: span.content_start, endByte: span.content_end, text: row.content_preview
        })
      };
    })
  };
}

/** Attaches PublicIssuedSpan handles onto full-view open_pointer source_evidence content and adjacent turns. */
export function attachOpenPointerIssuedSpans(response: SoulOpenPointerResponse, workspaceId: string): SoulOpenPointerResponse {
  if (response.object_kind !== "source_evidence") return response;
  const contentSpans = sliceSpansForOpenTarget(workspaceId, response.target, response.content.span, response.content.content);
  const adjacent = response.adjacent_context?.map((adj) => {
    const adjSpans = sliceSpansForOpenTarget(workspaceId, adj.target, adj.span, adj.content);
    return adjSpans === undefined ? adj : { ...adj, issued_spans: adjSpans };
  });
  return {
    ...response,
    content: contentSpans === undefined ? response.content : { ...response.content, issued_spans: contentSpans },
    ...(adjacent === undefined ? {} : { adjacent_context: adjacent })
  };
}

function sliceSpansForOpenTarget(
  workspaceId: string,
  target: SoulOpenPointerResponse["target"],
  span: SoulOpenPointerResponse["content"]["span"],
  text: string | null
) {
  if (target?.kind !== "source_evidence" || span === undefined || text === null) return undefined;
  if (span.content_end <= span.content_start || Buffer.byteLength(text, "utf8") !== span.content_end - span.content_start) return undefined;
  return issuePublicSpansForSlice({
    workspaceId, rootId: target.root_id, sourceVersion: target.source_version,
    contentDigest: target.content_digest, startByte: span.content_start, endByte: span.content_end, text
  });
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
  const obsProposals = caller.observation_proposals ?? [];
  const eqProposals = caller.equality_proposals ?? [];
  const diffProposals = caller.difference_proposals ?? [];
  if (obsProposals.length === 0 && eqProposals.length === 0 && diffProposals.length === 0) {
    return {
      taskEvidence: bindCallerTaskEvidence(caller, { queryText: input.request.query }),
      ...(caller.max_source_bytes === undefined ? {} : { policyMaxSourceBytes: caller.max_source_bytes }),
      nativeBytesRead: 0, workUnitsSpent: 0, memoryBytesSpent: 0
    };
  }
  if (input.fieldSource === undefined) {
    throw new AlayaError("UNAVAILABLE", "Source target reader is not available to resolve task_evidence proposals.");
  }
  const maxSourceBytes = caller.max_source_bytes ?? DEFAULT_MAX_PROPOSAL_SOURCE_BYTES;
  const meter = new SourceSemanticResourceLedger({
    work_units: PROPOSAL_WORK_UNITS_BUDGET,
    memory_bytes: Math.max(524_288, maxSourceBytes * 16)
  });
  let nativeBytesRead = 0;
  let sliceBytesRead = 0;
  const accountSliceAndStorage = {
    reserveSliceBytes(bytes: number, contextLabel: string): void {
      if (sliceBytesRead + bytes > maxSourceBytes) {
        throw new AlayaError("VALIDATION", `task_evidence proposal slice reads (${sliceBytesRead + bytes}B) exceed max_source_bytes (${maxSourceBytes}B) at ${contextLabel}`);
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
    const catalogsBySliceKey = new Map<string, HostSpanCatalog>();
    const catalogByPin = new Map<string, HostSpanCatalog>();
    const groupedProposals = new Map<string, { catalog: HostSpanCatalog; items: Array<{ index: number; proposal: CallerObservationProposal }> }>();
    for (let index = 0; index < obsProposals.length; index += 1) {
      const proposal = obsProposals[index]!;
      const resolved = resolveVerifiedProposalSlice(proposal, input.workspaceId, input.sessionKey, input.deliveryLabelStore);
      const { key, catalog } = await loadExposureCatalog({
        reader: input.fieldSource, workspaceId: input.workspaceId, sourceTarget: resolved.sourceTarget,
        asOf: resolved.asOf, sliceRange: resolved.sliceRange, deliverySlot: resolved.deliverySlot,
        observationId: proposal.observation_id, cache: catalogsBySliceKey, meter, account: accountSliceAndStorage
      });
      catalogByPin.set(resolved.pin16, catalog);
      let group = groupedProposals.get(key);
      if (group === undefined) {
        group = { catalog, items: [] };
        groupedProposals.set(key, group);
      }
      group.items.push({ index, proposal });
    }
    const resolvedObservationsByIndex: Array<GroundedObservation | undefined> = new Array(obsProposals.length);
    const rejectedObservationIds = new Set<string>();
    for (const group of groupedProposals.values()) {
      const candidates = group.items.map(({ proposal }) => toObservationInput(group.catalog, proposal, caller.contract.task_revision));
      const batch = admitGroundedObservations(group.catalog, candidates, { meter, verify_proposal_operands: true });
      for (let i = 0; i < batch.results.length; i += 1) {
        const res = batch.results[i]!;
        if (res.status === "rejected") {
          rejectedObservationIds.add(group.items[i]!.proposal.observation_id);
          continue;
        }
        resolvedObservationsByIndex[group.items[i]!.index] = res.observation;
      }
    }
    const resolvedObservations = resolvedObservationsByIndex.filter((obs): obs is GroundedObservation => obs !== undefined);
    const submittedObsIdSet = new Set([
      ...(caller.observations ?? []).map((o) => o.observation_id),
      ...resolvedObservations.map((o) => o.observation_id),
      ...rejectedObservationIds
    ]);
    await prevalidateAllSubmittedEdges({
      reader: input.fieldSource, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
      deliveryLabelStore: input.deliveryLabelStore, eqProposals, diffProposals, submittedObsIdSet,
      cache: catalogsBySliceKey, catalogByPin, meter, account: accountSliceAndStorage
    });
    await ensureCallerObservationCatalogs({
      reader: input.fieldSource, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
      deliveryLabelStore: input.deliveryLabelStore,
      observations: caller.observations ?? [],
      cache: catalogsBySliceKey, catalogByPin, meter, account: accountSliceAndStorage
    });
    const activeEqProposals = eqProposals.filter(
      (edge) => !rejectedObservationIds.has(edge.left_observation_id) && !rejectedObservationIds.has(edge.right_observation_id)
    );
    const activeDiffProposals = diffProposals.filter(
      (edge) => !rejectedObservationIds.has(edge.left_observation_id) && !rejectedObservationIds.has(edge.right_observation_id)
    );
    const allObservations = [...(caller.observations ?? []), ...resolvedObservations];
    await ensureExplicitEdgeSupportCatalogs({
      reader: input.fieldSource, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
      deliveryLabelStore: input.deliveryLabelStore, eqProposals: activeEqProposals, diffProposals: activeDiffProposals,
      allObservations, cache: catalogsBySliceKey, catalogByPin, meter, account: accountSliceAndStorage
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
    const bound = bindCallerTaskEvidence(caller, { queryText: input.request.query, resolvedObservations, resolvedEqualityEdges, resolvedDifferenceEdges });
    if (caller.max_source_bytes === undefined) {
      return { taskEvidence: bound, nativeBytesRead, workUnitsSpent: meter.spentWork, memoryBytesSpent: meter.spentBytes };
    }
    const debitedBytes = Math.max(sliceBytesRead, nativeBytesRead);
    const remainingSourceBytes = caller.max_source_bytes - debitedBytes;
    if (remainingSourceBytes <= 0) {
      throw new AlayaError("VALIDATION", `task_evidence proposal SQLite reads (${debitedBytes}B) exhausted max_source_bytes (${caller.max_source_bytes}B) before recall delivery`);
    }
    return {
      taskEvidence: { ...bound, max_source_bytes: remainingSourceBytes }, policyMaxSourceBytes: remainingSourceBytes,
      nativeBytesRead, workUnitsSpent: meter.spentWork, memoryBytesSpent: meter.spentBytes
    };
  } catch (error) {
    if (error instanceof SourceSemanticResourceExhausted) {
      throw new AlayaError("RESOURCE_EXHAUSTED", `task_evidence proposal resolution exhausted resource budget (${error.phase})`);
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
    const pin = computeExposureSlicePin({
      workspace_id: workspaceId, root_id: sourceTarget.root_id,
      source_version: sourceTarget.source_version, content_digest: sourceTarget.content_digest,
      start_byte: slice.startByte, end_byte: slice.endByte
    });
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

type StorageAccountant = Readonly<{
  reserveSliceBytes(bytes: number, contextLabel: string): void;
  currentStorageAllowance(requestedBytes: number): Readonly<{ workLimit: number; nativeByteLimit: number }>;
  onStorageRead(read: Readonly<{ nativeVisits: number; bytesRead: number }>): void;
}>;

async function loadExposureCatalog(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sourceTarget: SourceOpenTarget; asOf: string;
  sliceRange: DeliveredByteSpan; deliverySlot?: { delivery_id: string; label: string };
  observationId: string; cache: Map<string, HostSpanCatalog>;
  meter: SourceSemanticResourceLedger; account: StorageAccountant;
}>): Promise<{ key: string; catalog: HostSpanCatalog }> {
  const normalizedTarget = { ...input.sourceTarget, evidence_object_id: input.sourceTarget.evidence_object_id ?? null };
  const key = canonicalJson([normalizedTarget, input.sliceRange.startByte, input.sliceRange.endByte, input.deliverySlot ?? null]);
  const cached = input.cache.get(key);
  if (cached !== undefined) return { key, catalog: cached };
  const requestedBytes = input.sliceRange.endByte - input.sliceRange.startByte;
  input.account.reserveSliceBytes(requestedBytes, input.observationId);
  const opened = await openWorkspaceSourceTarget({
    reader: input.reader, workspaceId: input.workspaceId, sourceTarget: input.sourceTarget,
    startOffset: input.sliceRange.startByte, byteBudget: requestedBytes, evaluatedAsOf: input.asOf,
    allowance: input.account.currentStorageAllowance(requestedBytes),
    onRead: (read) => input.account.onStorageRead(read)
  });
  const span = opened.content.span, text = opened.content.content;
  if (span === undefined || text === null || span.content_start !== input.sliceRange.startByte || span.content_end !== input.sliceRange.endByte) {
    throw new AlayaError("NOT_FOUND", `Delivered source slice [${input.sliceRange.startByte}, ${input.sliceRange.endByte}) could not be reopened verbatim for ${input.observationId}`);
  }
  const exposure: SourceExposureDescriptor = {
    workspace_id: input.workspaceId, root_id: input.sourceTarget.root_id,
    source_version: input.sourceTarget.source_version, content_digest: input.sourceTarget.content_digest,
    start_byte: span.content_start, end_byte: span.content_end, text,
    ...(opened.content.source_time?.kind === "known" ? { recorded_at: opened.content.source_time.at } : {}),
    ...(input.deliverySlot === undefined ? {} : { delivery_slot: input.deliverySlot })
  };
  const catalog = issueHostSpanCatalog(exposure, { pin_span_ids: true }, input.meter);
  input.cache.set(key, catalog);
  return { key, catalog };
}

async function verifyAndLoadSessionPinnedSlice(input: Readonly<{
  spanId: string; ownerLabel: string; reader: SourceTargetOpenPort; workspaceId: string; sessionKey?: string;
  deliveryLabelStore?: RecallDeliveryLabelStore; cache: Map<string, HostSpanCatalog>;
  catalogByPin: Map<string, HostSpanCatalog>; meter: SourceSemanticResourceLedger; account: StorageAccountant;
}>): Promise<IssuedSpanEntry> {
  const pin16 = parsePinnedPublicSpanPin(input.spanId);
  if (pin16 === undefined) throw new AlayaError("VALIDATION", `${input.ownerLabel} span_id ${input.spanId} must be a server-issued pinned handle`);
  let catalog = input.catalogByPin.get(pin16);
  if (catalog === undefined) {
    const resolved = input.deliveryLabelStore?.resolveSliceByPin(input.workspaceId, pin16, input.sessionKey);
    if (resolved === undefined) throw new AlayaError("VALIDATION", `${input.ownerLabel} span_id ${input.spanId} does not match any delivered slice in this session`);
    const loaded = await loadExposureCatalog({
      reader: input.reader, workspaceId: input.workspaceId, sourceTarget: resolved.sourceTarget,
      asOf: resolved.asOf, sliceRange: resolved.deliveredSpan, deliverySlot: resolved.deliverySlot,
      observationId: input.ownerLabel, cache: input.cache, meter: input.meter, account: input.account
    });
    catalog = loaded.catalog;
    input.catalogByPin.set(pin16, catalog);
  }
  const entry = catalog.spans.find((s) => s.span_id === input.spanId);
  if (entry === undefined) throw new AlayaError("VALIDATION", `${input.ownerLabel} span_id ${input.spanId} does not exist in delivered slice catalog`);
  return entry;
}

async function ensureExplicitEdgeSupportCatalogs(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sessionKey?: string;
  deliveryLabelStore?: RecallDeliveryLabelStore;
  eqProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  diffProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  allObservations: readonly GroundedObservation[];
  cache: Map<string, HostSpanCatalog>; catalogByPin: Map<string, HostSpanCatalog>;
  meter: SourceSemanticResourceLedger; account: StorageAccountant;
}>): Promise<void> {
  const obsById = new Map(input.allObservations.map((obs) => [obs.observation_id, obs]));
  for (const edge of [...input.eqProposals, ...input.diffProposals]) {
    const left = obsById.get(edge.left_observation_id);
    const right = obsById.get(edge.right_observation_id);
    if (left === undefined || right === undefined) {
      throw new AlayaError("NOT_FOUND", `Edge proposal ${edge.edge_id} endpoints (${edge.left_observation_id}, ${edge.right_observation_id}) must exist`);
    }
    if (edge.supporting_span_ids !== undefined && edge.supporting_span_ids.length > 0) continue;
    for (const spanId of [left.mention_span.span_id, right.mention_span.span_id]) {
      await verifyAndLoadSessionPinnedSlice({
        spanId, ownerLabel: `Edge proposal ${edge.edge_id}`,
        reader: input.reader, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
        deliveryLabelStore: input.deliveryLabelStore, cache: input.cache,
        catalogByPin: input.catalogByPin, meter: input.meter, account: input.account
      });
    }
  }
}

function toObservationInput(catalog: HostSpanCatalog, proposal: CallerObservationProposal, defaultTaskRevision: string): GroundedObservationInput {
  return {
    observation_id: proposal.observation_id,
    task_revision: proposal.task_revision ?? defaultTaskRevision,
    root_id: catalog.exposure.root_id, source_version: catalog.exposure.source_version, content_digest: catalog.exposure.content_digest,
    mention_span_id: proposal.mention_span_id,
    ...(proposal.supporting_span_ids === undefined ? {} : { supporting_span_ids: proposal.supporting_span_ids }),
    ...(proposal.caller_quote === undefined ? {} : { caller_quote: proposal.caller_quote }), ...(proposal.value_quote === undefined ? {} : { value_quote: proposal.value_quote }),
    ...(proposal.observation_kind === undefined ? {} : { observation_kind: proposal.observation_kind }),
    ...(proposal.canonical_key === undefined ? {} : { canonical_key: proposal.canonical_key }),
    ...(proposal.compatibility_keys === undefined ? {} : { compatibility_keys: proposal.compatibility_keys }),
    subject_match: proposal.subject_match, category_match: proposal.category_match, realization_state: proposal.realization_state,
    ...(proposal.realization_guard === undefined ? {} : { realization_guard: proposal.realization_guard }),
    temporal_reading: proposal.temporal_reading,
    ...(proposal.state_value === undefined ? {} : { state_value: proposal.state_value }),
    ...(proposal.effective_at_iso === undefined ? {} : { effective_at_iso: proposal.effective_at_iso }),
    ...(catalog.exposure.recorded_at === undefined ? {} : { recorded_at: catalog.exposure.recorded_at }),
    ...(proposal.bindings === undefined ? {} : { bindings: proposal.bindings }),
    ...(proposal.goal_ids === undefined ? {} : { goal_ids: proposal.goal_ids }),
    ...(proposal.measure === undefined ? {} : { measure: proposal.measure }),
    ...(proposal.support_role === undefined ? {} : { support_role: proposal.support_role }),
    ...(proposal.referent_resolution === undefined ? {} : { referent_resolution: proposal.referent_resolution }),
    ...(proposal.supersedes_observation_id === undefined ? {} : { supersedes_observation_id: proposal.supersedes_observation_id })
  };
}

async function prevalidateAllSubmittedEdges(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sessionKey?: string;
  deliveryLabelStore?: RecallDeliveryLabelStore;
  eqProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  diffProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  submittedObsIdSet: ReadonlySet<string>;
  cache: Map<string, HostSpanCatalog>; catalogByPin: Map<string, HostSpanCatalog>;
  meter: SourceSemanticResourceLedger; account: StorageAccountant;
}>): Promise<void> {
  for (const edge of [...input.eqProposals, ...input.diffProposals]) {
    if (!input.submittedObsIdSet.has(edge.left_observation_id) || !input.submittedObsIdSet.has(edge.right_observation_id)) {
      throw new AlayaError("NOT_FOUND", `Edge proposal ${edge.edge_id} endpoints (${edge.left_observation_id}, ${edge.right_observation_id}) must exist`);
    }
    for (const spanId of edge.supporting_span_ids ?? []) {
      await verifyAndLoadSessionPinnedSlice({
        spanId, ownerLabel: `Edge proposal ${edge.edge_id}`,
        reader: input.reader, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
        deliveryLabelStore: input.deliveryLabelStore, cache: input.cache,
        catalogByPin: input.catalogByPin, meter: input.meter, account: input.account
      });
    }
  }
}

async function ensureCallerObservationCatalogs(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sessionKey?: string;
  deliveryLabelStore?: RecallDeliveryLabelStore;
  observations: readonly GroundedObservation[];
  cache: Map<string, HostSpanCatalog>; catalogByPin: Map<string, HostSpanCatalog>;
  meter: SourceSemanticResourceLedger; account: StorageAccountant;
}>): Promise<void> {
  for (const obs of input.observations) {
    if (obs.workspace_id !== input.workspaceId) throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} workspace_id mismatch`);
    const spans = [obs.mention_span, ...obs.supporting_spans, ...(obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.time_span] : [])];
    for (const span of spans) {
      const entry = await verifyAndLoadSessionPinnedSlice({
        spanId: span.span_id, ownerLabel: `Referenced observation ${obs.observation_id}`,
        reader: input.reader, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
        deliveryLabelStore: input.deliveryLabelStore, cache: input.cache,
        catalogByPin: input.catalogByPin, meter: input.meter, account: input.account
      });
      if (entry.abs_start !== span.abs_start || entry.abs_end !== span.abs_end || entry.text !== span.text
        || entry.root_id !== obs.root_id || entry.source_version !== obs.source_version || entry.content_digest !== obs.content_digest
        || span.root_id !== entry.root_id || span.source_version !== entry.source_version || span.content_digest !== entry.content_digest) {
        throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} span ${span.span_id} does not match delivered catalog`);
      }
    }
  }
}
