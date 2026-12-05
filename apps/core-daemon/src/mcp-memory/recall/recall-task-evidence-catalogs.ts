import { isDeepStrictEqual } from "node:util";
import {
  computeExposureSlicePin,
  hasTaskGroundingEof,
  issueHostSpanCatalog,
  observationOperandSpans,
  openWorkspaceSourceTarget,
  parsePinnedPublicSpanPin,
  versionedPinKey,
  type SourceTargetOpenPort
} from "@do-soul/alaya-core";
import {
  AlayaError,
  SourceEvidenceRootKindSchema,
  SourceSemanticResourceLedger,
  canonicalJson,
  sourceDisclosure,
  type CallerObservationProposal,
  type CallerTaskEvidenceRequest,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type PhysicalByteInterval,
  type SourceExposureDescriptor,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import type { DeliveredByteSpan, RecallDeliveryLabelStore } from "./recall-delivery-label-store.js";

type StorageAccountant = Readonly<{
  reserveSliceBytes(bytes: number, contextLabel: string): void;
  currentStorageAllowance(requestedBytes: number): Readonly<{ workLimit: number; nativeByteLimit: number }>;
  onStorageRead(read: Readonly<{ nativeVisits: number; bytesRead: number }>): void;
}>;

type RequestedSpansByPin = ReadonlyMap<string, ReadonlySet<string>>;

export function deliveredSliceInterval(workspace_id: string, target: SourceOpenTarget, slice: DeliveredByteSpan) {
  const { root_id, source_version, content_digest } = target;
  return { workspace_id, root_id, source_version, content_digest, start_byte: slice.startByte, end_byte: slice.endByte };
}

export function verifyCallerCoverage(input: Readonly<{
  handles: CallerTaskEvidenceRequest["caller_coverage"]; workspaceId: string; sessionKey?: string;
  store?: RecallDeliveryLabelStore;
  meter: SourceSemanticResourceLedger;
}>): readonly PhysicalByteInterval[] {
  const { handles, workspaceId, sessionKey, store, meter } = input;
  if (handles === undefined || store === undefined || sessionKey === undefined) return [];
  const verified = new Map<string, PhysicalByteInterval>();
  for (const handle of handles) {
    meter.charge(1, 0, "caller coverage handle");
    const slot = handle.delivery_id !== undefined && handle.label !== undefined
      ? store.resolve(workspaceId, handle.delivery_id, handle.label, sessionKey, true) : undefined;
    const target = slot?.status === "found" ? slot.sourceTarget : handle.source_target;
    if (target === undefined) continue;
    const slices = slot?.status === "found" ? slot.deliveredSlices :
      store.resolveTargetSlices(workspaceId, target, sessionKey, true)?.deliveredSlices ?? [];
    const expectedPin = handle.exposure_span_id === undefined ? undefined : parsePinnedPublicSpanPin(handle.exposure_span_id);
    if (handle.exposure_span_id !== undefined && expectedPin === undefined) continue;
    const matches = slices.filter((slice) => {
      meter.charge(1, 0, "caller coverage slice lookup");
      if (handle.exposure_start_byte !== undefined &&
        (handle.exposure_start_byte !== slice.startByte || handle.exposure_end_byte !== slice.endByte)) return false;
      return expectedPin === undefined || expectedPin === computeExposureSlicePin(deliveredSliceInterval(workspaceId, target, slice));
    });
    if (matches.length !== 1) continue;
    const interval = deliveredSliceInterval(workspaceId, target, matches[0]!);
    // The delivery proves these historical bytes. Core compares the full pin
    // to candidate snapshot pins before applying coverage.
    verified.set(canonicalJson([versionedPinKey(interval), interval.start_byte, interval.end_byte]), interval);
  }
  return [...verified.values()];
}

/** Collect handles before the first reopen. A pin only gains authority at the session lookup. */
export function collectRequestedSpans(caller: CallerTaskEvidenceRequest, meter: SourceSemanticResourceLedger): RequestedSpansByPin {
  const byPin = new Map<string, Set<string>>();
  const add = (id: string): void => {
    const pin = parsePinnedPublicSpanPin(id);
    if (pin === undefined) return;
    let ids = byPin.get(pin);
    if (ids === undefined) {
      meter.charge(1, 160, "proposal span pin index");
      byPin.set(pin, ids = new Set());
    }
    meter.charge(1, ids.has(id) ? 0 : 32, "proposal span handle index");
    ids.add(id);
  };
  for (const proposal of caller.observation_proposals ?? []) {
    add(proposal.mention_span_id);
    for (const id of proposal.supporting_span_ids ?? []) add(id);
    if (proposal.temporal_reading.kind === "interval") add(proposal.temporal_reading.time_span_id);
  }
  for (const observation of caller.observations ?? []) {
    for (const span of observationOperandSpans(observation)) add(span.span_id);
  }
  for (const proposals of [caller.equality_proposals, caller.difference_proposals]) {
    for (const edge of proposals ?? []) for (const id of edge.supporting_span_ids ?? []) add(id);
  }
  return byPin;
}

export async function loadExposureCatalog(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sourceTarget: SourceOpenTarget; asOf: string;
  sliceRange: DeliveredByteSpan; deliverySlot?: { delivery_id: string; label: string };
  observationId: string; cache: Map<string, HostSpanCatalog>;
  meter: SourceSemanticResourceLedger; account: StorageAccountant; requestedSpanIds: ReadonlySet<string>;
}>): Promise<{ key: string; catalog: HostSpanCatalog }> {
  const normalizedTarget = { ...input.sourceTarget, evidence_object_id: input.sourceTarget.evidence_object_id ?? null };
  const key = canonicalJson([normalizedTarget, input.sliceRange.startByte, input.sliceRange.endByte, input.deliverySlot ?? null]);
  const cached = input.cache.get(key);
  if (cached !== undefined) return { key, catalog: cached };
  const requestedBytes = input.sliceRange.endByte - input.sliceRange.startByte;
  input.account.reserveSliceBytes(requestedBytes, input.observationId);
  const exposure = await reopenSourceExposure({
    ...input, startByte: input.sliceRange.startByte, byteBudget: requestedBytes, minimumEnd: input.sliceRange.endByte
  });
  if (exposure === undefined || exposure.end_byte !== input.sliceRange.endByte) {
    throw new AlayaError("NOT_FOUND", `Delivered source slice [${input.sliceRange.startByte}, ${input.sliceRange.endByte}) could not be reopened verbatim for ${input.observationId}`);
  }
  const catalog = issueHostSpanCatalog(exposure, { pin_span_ids: true, requested_span_ids: input.requestedSpanIds }, input.meter);
  input.cache.set(key, catalog);
  return { key, catalog };
}

async function reopenSourceExposure(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sourceTarget: SourceOpenTarget; asOf: string;
  startByte: number; byteBudget: number; minimumEnd: number; account: StorageAccountant;
  deliverySlot?: { delivery_id: string; label: string };
}>): Promise<SourceExposureDescriptor | undefined> {
  const opened = await openWorkspaceSourceTarget({
    reader: input.reader, workspaceId: input.workspaceId, sourceTarget: input.sourceTarget,
    startOffset: input.startByte, byteBudget: input.byteBudget, evaluatedAsOf: input.asOf,
    allowance: input.account.currentStorageAllowance(input.byteBudget),
    onRead: (read) => input.account.onStorageRead(read)
  });
  const span = opened.content.span, text = opened.content.content;
  const target = opened.target, disclosure = opened.content.source_disclosure;
  if (span === undefined || text === null || span.content_start !== input.startByte || span.content_end < input.minimumEnd ||
      target?.kind !== "source_evidence" || target.root_kind !== input.sourceTarget.root_kind ||
      versionedPinKey(target) !== versionedPinKey(input.sourceTarget, input.workspaceId)) {
    return undefined;
  }
  const eof = hasTaskGroundingEof(span.content_end, {
    end_byte: span.content_end, complete: span.content_complete, retainedExtent: span.retained_extent,
    pinnedSourceRecord: target.root_kind === "source_record", originalBody: span.original_complete,
    disclosure: disclosure === undefined ? undefined : sourceDisclosure(disclosure)
  });
  return {
    workspace_id: input.workspaceId, root_id: input.sourceTarget.root_id,
    source_version: input.sourceTarget.source_version, content_digest: input.sourceTarget.content_digest,
    start_byte: span.content_start, end_byte: span.content_end, text,
    ...(eof ? { more_after: false } : {}),
    ...(opened.content.source_time?.kind === "known" ? { recorded_at: opened.content.source_time.at } : {}),
    ...(input.deliverySlot === undefined ? {} : { delivery_slot: input.deliverySlot })
  };
}

type SessionCatalogAccess = Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sessionKey?: string;
  deliveryLabelStore?: RecallDeliveryLabelStore; cache: Map<string, HostSpanCatalog>;
  catalogByPin: Map<string, HostSpanCatalog>; meter: SourceSemanticResourceLedger; account: StorageAccountant;
  requestedByPin: RequestedSpansByPin;
}>;

async function verifyAndLoadSessionPinnedSlice(input: SessionCatalogAccess & Readonly<{
  spanId: string; ownerLabel: string;
}>): Promise<{ entry: IssuedSpanEntry; catalog: HostSpanCatalog }> {
  const pin16 = parsePinnedPublicSpanPin(input.spanId);
  if (pin16 === undefined) throw new AlayaError("VALIDATION", `${input.ownerLabel} span_id ${input.spanId} must be a server-issued pinned handle`);
  const requested = input.requestedByPin.get(pin16);
  let catalog = input.catalogByPin.get(pin16);
  if (catalog === undefined) {
    const resolved = input.deliveryLabelStore?.resolveSliceByPin(input.workspaceId, pin16, input.sessionKey);
    if (resolved === undefined) throw new AlayaError("VALIDATION", `${input.ownerLabel} span_id ${input.spanId} does not match any delivered slice in this session`);
    const loaded = await loadExposureCatalog({
      reader: input.reader, workspaceId: input.workspaceId, sourceTarget: resolved.sourceTarget,
      asOf: resolved.asOf, sliceRange: resolved.deliveredSpan, deliverySlot: resolved.deliverySlot,
      observationId: input.ownerLabel, cache: input.cache, meter: input.meter, account: input.account,
      requestedSpanIds: requested ?? new Set([input.spanId])
    });
    catalog = loaded.catalog;
    input.catalogByPin.set(pin16, catalog);
  }
  let entry = catalog.spans.find((s) => s.span_id === input.spanId);
  if (entry === undefined && !requested?.has(input.spanId)) {
    // A late lookup can reuse the authenticated exposure without rereading it or rebuilding earlier rows.
    const key = canonicalJson(["additional span", pin16, input.spanId]);
    catalog = input.cache.get(key) ?? issueHostSpanCatalog(catalog.exposure, {
      pin_span_ids: true, requested_span_ids: new Set([input.spanId])
    }, input.meter);
    entry = catalog.spans[0];
    if (entry !== undefined) input.cache.set(key, catalog);
  }
  if (entry === undefined) throw new AlayaError("VALIDATION", `${input.ownerLabel} span_id ${input.spanId} does not exist in delivered slice catalog`);
  return { entry, catalog };
}

export async function ensureExplicitEdgeSupportCatalogs(input: SessionCatalogAccess & Readonly<{
  eqProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  diffProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  allObservations: readonly GroundedObservation[];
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
      await verifyAndLoadSessionPinnedSlice({ ...input, spanId, ownerLabel: `Edge proposal ${edge.edge_id}` });
    }
  }
}

export function toObservationInput(catalog: HostSpanCatalog, proposal: CallerObservationProposal, defaultTaskRevision: string): GroundedObservationInput {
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
    ...(proposal.binding_assertions === undefined ? {} : { binding_assertions: proposal.binding_assertions }),
    ...(proposal.goal_ids === undefined ? {} : { goal_ids: proposal.goal_ids }),
    ...(proposal.measure === undefined ? {} : { measure: proposal.measure }),
    ...(proposal.support_role === undefined ? {} : { support_role: proposal.support_role }),
    ...(proposal.referent_resolution === undefined ? {} : { referent_resolution: proposal.referent_resolution }),
    ...(proposal.supersedes_observation_id === undefined ? {} : { supersedes_observation_id: proposal.supersedes_observation_id })
  };
}

export async function prevalidateAllSubmittedEdges(input: SessionCatalogAccess & Readonly<{
  eqProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  diffProposals: readonly Readonly<{ edge_id: string; left_observation_id: string; right_observation_id: string; supporting_span_ids?: readonly string[] }>[];
  submittedObsIdSet: ReadonlySet<string>;
}>): Promise<void> {
  for (const edge of [...input.eqProposals, ...input.diffProposals]) {
    if (!input.submittedObsIdSet.has(edge.left_observation_id) || !input.submittedObsIdSet.has(edge.right_observation_id)) {
      throw new AlayaError("NOT_FOUND", `Edge proposal ${edge.edge_id} endpoints (${edge.left_observation_id}, ${edge.right_observation_id}) must exist`);
    }
    for (const spanId of edge.supporting_span_ids ?? []) {
      await verifyAndLoadSessionPinnedSlice({ ...input, spanId, ownerLabel: `Edge proposal ${edge.edge_id}` });
    }
  }
}

export async function verifyCallerObservationCatalogs(input: SessionCatalogAccess & Readonly<{
  observations: readonly GroundedObservation[];
  requirePinnedHandles: boolean;
  asOf: string;
  remainingSourceBytes: () => number;
}>): Promise<Readonly<{ observations: readonly GroundedObservation[]; legacyExposures: readonly SourceExposureDescriptor[] }>> {
  const verified: GroundedObservation[] = [];
  const legacyEnds = new Map<string, number>();
  const legacyExposures = new Map<string, SourceExposureDescriptor | null>();
  if (!input.requirePinnedHandles) {
    for (const obs of input.observations) {
      const spans = observationOperandSpans(obs);
      if (spans.some((span) => parsePinnedPublicSpanPin(span.span_id) !== undefined)) continue;
      const pin = versionedPinKey(obs);
      legacyEnds.set(pin, Math.max(legacyEnds.get(pin) ?? 0, ...spans.map(({ abs_end }) => abs_end)));
    }
  }
  for (const obs of input.observations) {
    if (obs.workspace_id !== input.workspaceId) throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} workspace_id mismatch`);
    const operands = observationOperandSpans(obs);
    if (!input.requirePinnedHandles && !operands.some((span) => parsePinnedPublicSpanPin(span.span_id) !== undefined)) {
      const pin = versionedPinKey(obs);
      if (!legacyExposures.has(pin)) {
        legacyExposures.set(pin, await reopenLegacySource(input, obs, legacyEnds.get(pin)!) ?? null);
      }
      verified.push(obs);
      continue;
    }
    const verifiedSpans = new Map<IssuedSpanEntry, IssuedSpanEntry>();
    let mentionExposure: SourceExposureDescriptor | undefined;
    for (const span of operands) {
      const { entry, catalog } = await verifyAndLoadSessionPinnedSlice({
        ...input, spanId: span.span_id, ownerLabel: `Referenced observation ${obs.observation_id}`
      });
      if (entry.root_id !== obs.root_id || entry.source_version !== obs.source_version || entry.content_digest !== obs.content_digest
        || !isDeepStrictEqual(entry, { ...span, workspace_id: span.workspace_id ?? input.workspaceId })) {
        throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} span ${span.span_id} does not match delivered catalog`);
      }
      verifiedSpans.set(span, entry);
      if (span === obs.mention_span) mentionExposure = catalog.exposure;
    }
    const exposure = mentionExposure!;
    if (obs.recorded_at !== undefined && obs.recorded_at !== exposure.recorded_at) {
      throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} recorded_at does not match delivered catalog`);
    }
    const readTarget = obs.read_target;
    if (readTarget?.kind === "pinned_source" && (readTarget.workspace_id !== obs.workspace_id || readTarget.root_id !== obs.root_id
      || readTarget.source_version !== obs.source_version || readTarget.content_digest !== obs.content_digest)) {
      throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} read target does not match delivered catalog`);
    }
    verified.push({
      ...obs,
      mention_span: verifiedSpans.get(obs.mention_span)!,
      supporting_spans: obs.supporting_spans.map((span) => verifiedSpans.get(span)!),
      temporal_reading: obs.temporal_reading.kind === "undated" ? obs.temporal_reading : {
        ...obs.temporal_reading, time_span: verifiedSpans.get(obs.temporal_reading.time_span)!
      },
      ...(exposure.recorded_at === undefined ? {} : { recorded_at: exposure.recorded_at }),
      read_target: {
        kind: "pinned_source", workspace_id: input.workspaceId, root_id: obs.root_id,
        source_version: obs.source_version, content_digest: obs.content_digest,
        ...(exposure.delivery_slot ?? {})
      }
    });
  }
  return { observations: verified, legacyExposures: [...legacyExposures.values()].filter((exp) => exp !== null) };
}

async function reopenLegacySource(
  input: SessionCatalogAccess & Readonly<{ asOf: string; remainingSourceBytes: () => number }>,
  obs: GroundedObservation, minimumEnd: number
): Promise<SourceExposureDescriptor | undefined> {
  // Full legacy rows carry a versioned source pin but no issued slice. Open the source
  // prefix so cited subspans cannot hide their governing clause or quantity qualifiers.
  const byteBudget = Math.min(65_536, input.remainingSourceBytes());
  if (minimumEnd > byteBudget || minimumEnd <= 0) return undefined;
  const { root_id, source_version, content_digest } = obs;
  for (const root_kind of SourceEvidenceRootKindSchema.options) {
    try {
      const exposure = await reopenSourceExposure({
        ...input, sourceTarget: { root_kind, root_id, source_version, content_digest },
        startByte: 0, minimumEnd, byteBudget
      });
      if (exposure === undefined) continue;
      input.account.reserveSliceBytes(exposure.end_byte, obs.observation_id);
      input.meter.retain(exposure, "legacy reopened proposal exposure");
      return exposure;
    } catch (error) {
      if (!(error instanceof AlayaError) || (error.code !== "NOT_FOUND" && error.code !== "CONFLICT")) throw error;
    }
  }
  return undefined;
}
