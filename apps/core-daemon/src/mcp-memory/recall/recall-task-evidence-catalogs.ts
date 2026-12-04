import { isDeepStrictEqual } from "node:util";
import {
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
  SourceSemanticResourceLedger,
  canonicalJson,
  sourceDisclosure,
  type CallerObservationProposal,
  type GroundedObservation,
  type GroundedObservationInput,
  type HostSpanCatalog,
  type IssuedSpanEntry,
  type SourceExposureDescriptor,
  type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import type { DeliveredByteSpan, RecallDeliveryLabelStore } from "./recall-delivery-label-store.js";

export type StorageAccountant = Readonly<{
  reserveSliceBytes(bytes: number, contextLabel: string): void;
  currentStorageAllowance(requestedBytes: number): Readonly<{ workLimit: number; nativeByteLimit: number }>;
  onStorageRead(read: Readonly<{ nativeVisits: number; bytesRead: number }>): void;
}>;

export async function loadExposureCatalog(input: Readonly<{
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
  const target = opened.target, disclosure = opened.content.source_disclosure;
  if (span === undefined || text === null || span.content_start !== input.sliceRange.startByte || span.content_end !== input.sliceRange.endByte ||
      target?.kind !== "source_evidence" || target.root_kind !== input.sourceTarget.root_kind ||
      versionedPinKey(target) !== versionedPinKey(input.sourceTarget, input.workspaceId)) {
    throw new AlayaError("NOT_FOUND", `Delivered source slice [${input.sliceRange.startByte}, ${input.sliceRange.endByte}) could not be reopened verbatim for ${input.observationId}`);
  }
  const eof = hasTaskGroundingEof(span.content_end, {
    end_byte: span.content_end, complete: span.content_complete, retainedExtent: span.retained_extent,
    pinnedSourceRecord: target.root_kind === "source_record", originalBody: span.original_complete,
    disclosure: disclosure === undefined ? undefined : sourceDisclosure(disclosure)
  });
  const exposure: SourceExposureDescriptor = {
    workspace_id: input.workspaceId, root_id: input.sourceTarget.root_id,
    source_version: input.sourceTarget.source_version, content_digest: input.sourceTarget.content_digest,
    start_byte: span.content_start, end_byte: span.content_end, text,
    ...(eof ? { more_after: false } : {}),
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
}>): Promise<{ entry: IssuedSpanEntry; catalog: HostSpanCatalog }> {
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
  return { entry, catalog };
}

export async function ensureExplicitEdgeSupportCatalogs(input: Readonly<{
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

export async function prevalidateAllSubmittedEdges(input: Readonly<{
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

export async function verifyCallerObservationCatalogs(input: Readonly<{
  reader: SourceTargetOpenPort; workspaceId: string; sessionKey?: string;
  deliveryLabelStore?: RecallDeliveryLabelStore;
  observations: readonly GroundedObservation[];
  requirePinnedHandles: boolean;
  cache: Map<string, HostSpanCatalog>; catalogByPin: Map<string, HostSpanCatalog>;
  meter: SourceSemanticResourceLedger; account: StorageAccountant;
}>): Promise<readonly GroundedObservation[]> {
  const verified: GroundedObservation[] = [];
  for (const obs of input.observations) {
    if (obs.workspace_id !== input.workspaceId) throw new AlayaError("VALIDATION", `Referenced observation ${obs.observation_id} workspace_id mismatch`);
    const operands = observationOperandSpans(obs);
    if (!input.requirePinnedHandles && !operands.some((span) => parsePinnedPublicSpanPin(span.span_id) !== undefined)) {
      // Legacy rows cite current-delivery bytes, which the receipt verifier checks after encoding.
      verified.push(obs);
      continue;
    }
    const verifiedSpans = new Map<IssuedSpanEntry, IssuedSpanEntry>();
    let mentionExposure: SourceExposureDescriptor | undefined;
    for (const span of operands) {
      const { entry, catalog } = await verifyAndLoadSessionPinnedSlice({
        spanId: span.span_id, ownerLabel: `Referenced observation ${obs.observation_id}`,
        reader: input.reader, workspaceId: input.workspaceId, sessionKey: input.sessionKey,
        deliveryLabelStore: input.deliveryLabelStore, cache: input.cache,
        catalogByPin: input.catalogByPin, meter: input.meter, account: input.account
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
  return verified;
}
