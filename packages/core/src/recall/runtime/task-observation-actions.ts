import {
  sourceIndexEntry,
  sourceRecallTarget,
  type GapLegalAction,
  type GroundedObservation,
  type IndexEntry,
  type RecallMemberIndexLine,
  type SourceEvidenceRootKind
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import { sourceObservationRowEligible } from "../conditional-field/observers/observation-admission.js";
import type { SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import { sourceFactsSatisfyFilters } from "../conditional-field/query/ordinary-language.js";
import { mergePinnedByteRuns } from "../observation/physical-interval-coverage.js";
import { tokenizeNeutral } from "../observation/task-gap-routing.js";
import { MEMORY_PAYLOAD_READ_RESERVE, sourceMetadataFrom } from "./index-payload.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
import { consumerSupportsSourceEvidence } from "./recall-consumer-compatibility.js";
import type { RecallSourceMetadata } from "./recall-service-results.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";

type ExtraFragment = NonNullable<PassageItemEnrichment["extra_fragments"]>[number];

export type PoolSlot = {
  entry: IndexEntry;
  preview: string;
  start_byte: number;
  end_byte: number;
  retained_extent: "body" | "excerpt" | "gist";
  content_complete: boolean;
  original_complete: boolean;
  metadata?: RecallSourceMetadata;
  extra_fragments?: ExtraFragment[];
};

export type ActionExecutionOutcome = Readonly<{
  outcome: "observed" | "read_failed" | "resource_limited";
  workCost: number;
  newlyCoveredBytes: number;
  addedRootIds: string[];
  readonly interruptedByResourceLimit?: boolean;
}>;

function remainingLoopMemoryBytes(
  input: ConditionalFieldRecallRequest,
  cost: RequestCostLedger,
  releasedPreLoopNativeBytes = 0
): number {
  const snap = cost.snapshot();
  return Math.max(
    0,
    input.budget.memory_bytes - Math.max(0, snap.native_bytes - releasedPreLoopNativeBytes) - snap.charged_retained_bytes
  );
}

function hydratedSourceRowEligible(
  input: ConditionalFieldRecallRequest,
  effectiveAsOf: string | undefined,
  row: SourceRootObserverRow
): boolean {
  if (input.result_kind_view === "memory_only" || !consumerSupportsSourceEvidence(input)) return false;
  if (input.source_id !== undefined && row.root_id !== input.source_id) return false;
  if ((input.claim_demands?.length ?? 0) > 0) return false;
  if (!sourceObservationRowEligible(input.authorized_scopes, effectiveAsOf, row)) return false;
  return sourceFactsSatisfyFilters(
    {
      ...(input.since === undefined ? {} : { since: input.since }),
      ...(input.until === undefined ? {} : { until: input.until }),
      ...(input.time_field === undefined ? {} : { time_field: input.time_field }),
      ...(input.dimension_filter === undefined ? {} : { dimension_filter: input.dimension_filter }),
      ...(input.domain_tag_filter === undefined ? {} : { domain_tag_filter: input.domain_tag_filter })
    },
    {
      root_kind: row.kind,
      event_time: row.event_time ?? null,
      content: row.content,
      content_complete: row.content_complete,
      original_complete: row.original_complete,
      content_start: row.content_start
    }
  ) === "true";
}

function sourceEvidenceDisallowed(input: ConditionalFieldRecallRequest): boolean {
  return input.result_kind_view === "memory_only" || !consumerSupportsSourceEvidence(input) || (input.claim_demands?.length ?? 0) > 0;
}

/** Computes remaining work budget on RequestCostLedger from budgeted work minus spent phases and field work. */
export function remainingRequestWorkUnits(input: ConditionalFieldRecallRequest, cost: RequestCostLedger): number {
  const snapshot = cost.snapshot();
  const phaseSpent = Object.values(snapshot.phases).reduce((sum, ph) => sum + (ph?.budget_work ?? 0), 0);
  const spent = Math.max(phaseSpent, cost.totalBudgetWork() ?? 0);
  return Math.max(0, input.budget.work_units - Math.trunc(spent));
}

export function availableLoopWork(input: ConditionalFieldRecallRequest, cost: RequestCostLedger, finalizationReserve: number): number {
  return Math.max(0, remainingRequestWorkUnits(input, cost) - Math.max(0, finalizationReserve));
}

function chargedPageBytes(
  page: Readonly<{ bytesRead: number; metadataBytes?: number; nativeBytes?: number }>
): number {
  return Math.max(page.bytesRead + (page.metadataBytes ?? 0), page.nativeBytes ?? 0);
}

function chargePayloadWork(
  cost: RequestCostLedger,
  work: number,
  rowsRead: number,
  bytesRead: number,
  nativeVisits = work
): void {
  cost.add("payload", { budget_work: work, native_visits: nativeVisits, native_rows: rowsRead, native_bytes: bytesRead });
  if (work > 0) cost.addFieldBudgetWork(work);
}

/** Dispatches one legal bounded observation action against snapshot-consistent ObserverReaders. */
export function executeGapAction(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  gap: GapLegalAction;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>;
  budgetMaxTokens: number;
  memberIndex?: readonly RecallMemberIndexLine[];
  cost: RequestCostLedger;
  finalizationReserve?: number;
  effectiveAsOf?: string;
  releasedPreLoopNativeBytes?: number;
}>): ActionExecutionOutcome {
  const {
    input, gap, pool, budgetMaxTokens, memberIndex, cost,
    finalizationReserve = 0, effectiveAsOf = input.as_of, releasedPreLoopNativeBytes = 0
  } = params;
  if (gap.kind === "open_at") return executeOpenAt(input, gap, pool, budgetMaxTokens, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
  if (gap.kind === "adjacent_turns") return executeAdjacentTurns(input, gap, pool, budgetMaxTokens, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
  if (gap.kind === "open_directory_entry") return executeOpenDirectoryEntry(input, gap, pool, budgetMaxTokens, memberIndex, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
  return executeBridgeRecall(input, gap, pool, budgetMaxTokens, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
}

function executeOpenAt(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "open_at" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  budgetMaxTokens: number,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
): ActionExecutionOutcome {
  if (input.readers.sourceRoot === undefined) {
    return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || remBytes < 1) {
    return { outcome: "resource_limited", workCost: 0, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const slot = pool.byRoot.get(gap.root_id);
  const rootKind: SourceEvidenceRootKind = slot?.entry.target.kind === "source_evidence" ? slot.entry.target.root_kind : "source_record";
  const rev = gap.target.kind === "pinned_source" ? gap.target.source_version : slot?.entry.target.kind === "source_evidence" ? slot.entry.target.source_version : undefined;
  const dig = gap.target.kind === "pinned_source" ? gap.target.content_digest : slot?.entry.target.kind === "source_evidence" ? slot.entry.target.content_digest : undefined;
  const page = input.readers.sourceRoot({
    purpose: "payload", workspaceId: input.workspace_id, rootKind, rootId: gap.root_id,
    ...(rev === undefined ? {} : { revision: rev }), ...(dig === undefined ? {} : { digest: dig }),
    offset: gap.byte_offset, byteLimit: Math.min(16_384, budgetMaxTokens, remBytes),
    nativeByteLimit: Math.min(remBytes, Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))),
    workLimit: available
  });
  const resourceLimited = page.resourceLimited === true && !page.unavailable;
  const hasUsableRow = !page.unavailable && page.row !== null && page.row.content !== undefined && (!resourceLimited || page.row.content.length > 0);
  const work = hasUsableRow ? Math.max(1, page.nativeWork ?? page.rowsRead) : (resourceLimited ? Math.max(0, page.nativeWork ?? page.rowsRead) : Math.max(1, page.nativeWork ?? page.rowsRead));
  chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
  if (!hasUsableRow) {
    return { outcome: resourceLimited ? "resource_limited" : "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const row = page.row!;
  if (!hydratedSourceRowEligible(input, effectiveAsOf, row)) {
    return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const effectiveRow: SourceRootObserverRow = { ...row, content_complete: !resourceLimited && row.content_complete !== false };
  const chunkText = effectiveRow.content!;
  const chunkStart = effectiveRow.content_start ?? gap.byte_offset;
  const chunkEnd = effectiveRow.content_end ?? (chunkStart + Buffer.byteLength(chunkText, "utf8"));
  if (slot !== undefined) {
    if (slot.entry.target.kind === "source_evidence" &&
      (slot.entry.target.source_version !== effectiveRow.revision || slot.entry.target.content_digest !== effectiveRow.digest)) {
      throw new CoreError("CONFLICT", `Pin mismatch on open_at for root ${gap.root_id}`);
    }
    const newlyCoveredBytes = mergeChunkIntoSlot(slot, chunkStart, chunkEnd, chunkText, effectiveRow.content_complete !== false, effectiveRow.role, budgetMaxTokens);
    if (resourceLimited && newlyCoveredBytes === 0) return { outcome: "resource_limited", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
    return { outcome: "observed", workCost: work, newlyCoveredBytes, addedRootIds: [gap.root_id] };
  }
  if (gap.target.kind === "pinned_source" &&
    (effectiveRow.revision !== gap.target.source_version || effectiveRow.digest !== gap.target.content_digest)) {
    return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens);
  if (resourceLimited && added === 0) return { outcome: "resource_limited", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  return { outcome: "observed", workCost: work, newlyCoveredBytes: added, addedRootIds: added > 0 ? [effectiveRow.root_id] : [] };
}

function mergeChunkIntoSlot(
  slot: PoolSlot, chunkStart: number, chunkEnd: number, chunkText: string, chunkComplete: boolean, role: string | undefined, budgetMaxTokens: number
): number {
  const incomingBytes = Buffer.from(chunkText, "utf8");
  if (chunkEnd <= chunkStart || incomingBytes.length !== chunkEnd - chunkStart) {
    throw new CoreError("CONFLICT", "Invalid byte span dimensions in observation slice");
  }
  const existingFragments = [
    { start_byte: slot.start_byte, end_byte: slot.end_byte, bytes: Buffer.from(slot.preview, "utf8") },
    ...(slot.extra_fragments ?? []).map((f) => ({
      start_byte: f.start_byte, end_byte: f.end_byte, bytes: Buffer.from(f.text, "utf8")
    }))
  ];
  const mergedRuns = mergePinnedByteRuns([...existingFragments, { start_byte: chunkStart, end_byte: chunkEnd, bytes: incomingBytes }]);
  if (mergedRuns === undefined) {
    throw new CoreError("CONFLICT", "Conflicting overlapping byte slices under pinned source");
  }
  const prevSpan = slot.end_byte - slot.start_byte;
  if (chunkStart <= slot.end_byte && chunkEnd >= slot.start_byte && Math.max(slot.end_byte, chunkEnd) - Math.min(slot.start_byte, chunkStart) <= budgetMaxTokens) {
    const newStart = Math.min(slot.start_byte, chunkStart);
    const newEnd = Math.max(slot.end_byte, chunkEnd);
    const contiguous = mergedRuns.find((run) => run.start_byte <= newStart && run.end_byte >= newEnd);
    if (contiguous !== undefined && contiguous.bytes.length <= budgetMaxTokens) {
      slot.preview = contiguous.bytes.toString("utf8");
      slot.start_byte = contiguous.start_byte;
      slot.end_byte = contiguous.end_byte;
      slot.content_complete = slot.content_complete || chunkComplete;
      if (slot.entry.target.kind === "source_evidence") {
        slot.entry = {
          ...slot.entry,
          target: sourceRecallTarget({
            ...slot.entry.target,
            span: {
              content_start: contiguous.start_byte,
              content_end: contiguous.end_byte,
              retained_extent: slot.retained_extent,
              content_complete: slot.content_complete,
              original_complete: slot.original_complete
            }
          })
        };
      }
      return Math.max(0, (contiguous.end_byte - contiguous.start_byte) - prevSpan);
    }
  }
  const existing = slot.extra_fragments ?? [];
  if (!existing.some((f) => f.start_byte === chunkStart && f.end_byte === chunkEnd)) {
    slot.extra_fragments = [...existing, { start_byte: chunkStart, end_byte: chunkEnd, text: chunkText, content_complete: chunkComplete, ...(role === undefined ? {} : { recorded_role: role }) }];
  }
  return Math.max(0, chunkEnd - chunkStart);
}

function executeAdjacentTurns(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "adjacent_turns" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  budgetMaxTokens: number,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
): ActionExecutionOutcome {
  if (input.readers.adjacentSourceRoots === undefined) {
    return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || remBytes < 1) {
    return { outcome: "resource_limited", workCost: 0, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const page = input.readers.adjacentSourceRoots({
    workspaceId: input.workspace_id, rootId: gap.root_id, steps: gap.adjacent_turns,
    asOf: effectiveAsOf ?? input.as_of, byteLimit: Math.min(16_384, budgetMaxTokens, remBytes),
    nativeByteLimit: Math.min(remBytes, Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))),
    workLimit: available, authorizedScopes: input.authorized_scopes
  });
  const resourceLimited = page.resourceLimited === true && !page.unavailable;
  const work = resourceLimited ? Math.max(0, page.nativeWork ?? page.rowsRead) : Math.max(1, page.nativeWork ?? page.rowsRead);
  chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
  if (resourceLimited) return { outcome: "resource_limited", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  if (page.unavailable || page.rows.length === 0) return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  let newlyCoveredBytes = 0;
  let eligibleCount = 0;
  const addedRootIds: string[] = [];
  for (const adj of page.rows) {
    if (!hydratedSourceRowEligible(input, effectiveAsOf, adj.row)) continue;
    eligibleCount += 1;
    const added = upsertHydratedRowIntoPool(input, pool, adj.row, budgetMaxTokens);
    if (added > 0) addedRootIds.push(adj.row.root_id);
    newlyCoveredBytes += added;
  }
  if (eligibleCount === 0) {
    return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  return { outcome: "observed", workCost: work, newlyCoveredBytes, addedRootIds };
}

function executeOpenDirectoryEntry(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "open_directory_entry" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  budgetMaxTokens: number,
  memberIndex: readonly RecallMemberIndexLine[] | undefined,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
): ActionExecutionOutcome {
  const line = memberIndex?.find((l) => l.label === gap.target.label);
  const srcTarget = line?.source_target;
  if (srcTarget === undefined || input.readers.sourceRoot === undefined) {
    return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || remBytes < 1) {
    return { outcome: "resource_limited", workCost: 0, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const page = input.readers.sourceRoot({
    purpose: "payload", workspaceId: input.workspace_id, rootKind: srcTarget.root_kind, rootId: srcTarget.root_id,
    revision: srcTarget.source_version, digest: srcTarget.content_digest, evidenceObjectId: srcTarget.evidence_object_id,
    offset: 0, byteLimit: Math.min(16_384, budgetMaxTokens, remBytes),
    nativeByteLimit: Math.min(remBytes, Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))),
    workLimit: available
  });
  const resourceLimited = page.resourceLimited === true && !page.unavailable;
  const hasUsableRow = !page.unavailable && page.row !== null && (!resourceLimited || (page.row.content?.length ?? 0) > 0);
  const work = hasUsableRow ? Math.max(1, page.nativeWork ?? page.rowsRead) : (resourceLimited ? Math.max(0, page.nativeWork ?? page.rowsRead) : Math.max(1, page.nativeWork ?? page.rowsRead));
  chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
  if (!hasUsableRow) {
    return { outcome: resourceLimited ? "resource_limited" : "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const row = page.row!;
  if (!hydratedSourceRowEligible(input, effectiveAsOf, row)) {
    return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const effectiveRow: SourceRootObserverRow = { ...row, content_complete: !resourceLimited && row.content_complete !== false };
  const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens);
  if (resourceLimited && added === 0) return { outcome: "resource_limited", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  return { outcome: "observed", workCost: work, newlyCoveredBytes: added, addedRootIds: added > 0 ? [effectiveRow.root_id] : [] };
}

function executeBridgeRecall(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "bridge_recall" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  budgetMaxTokens: number,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
): ActionExecutionOutcome {
  const available = availableLoopWork(input, cost, finalizationReserve);
  if (available < MEMORY_PAYLOAD_READ_RESERVE + 1 || remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes) < 1) {
    return { outcome: "resource_limited", workCost: 0, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const collected = collectBridgeCandidateTargets(input, gap, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
  if (collected.resourceLimited) {
    return { outcome: "resource_limited", workCost: collected.workCost, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  if (collected.targets.length === 0 || input.readers.sourceRoot === undefined) {
    return { outcome: "read_failed", workCost: Math.max(1, collected.workCost), newlyCoveredBytes: 0, addedRootIds: [] };
  }
  let newlyCoveredBytes = 0;
  let workCost = collected.workCost;
  let hitResourceLimit = false;
  const addedRootIds: string[] = [];
  for (const t of collected.targets) {
    if (pool.byRoot.has(t.root_id)) continue;
    const rem = availableLoopWork(input, cost, finalizationReserve);
    const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
    const hydrateAvail = addedRootIds.length > 0 ? rem - 1 : rem;
    if (hydrateAvail < 1 || remBytes < 1) {
      hitResourceLimit = true;
      break;
    }
    const page = input.readers.sourceRoot({
      purpose: "payload", workspaceId: input.workspace_id, rootKind: t.root_kind, rootId: t.root_id,
      revision: t.source_version, digest: t.content_digest, evidenceObjectId: t.evidence_object_id,
      offset: 0, byteLimit: Math.min(16_384, budgetMaxTokens, remBytes),
      nativeByteLimit: Math.min(remBytes, Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))),
      workLimit: hydrateAvail
    });
    const resourceLimited = page.resourceLimited === true && !page.unavailable;
    const hasUsableRow = !page.unavailable && page.row !== null && (!resourceLimited || (page.row.content?.length ?? 0) > 0);
    const w = hasUsableRow ? Math.max(1, page.nativeWork ?? page.rowsRead) : (resourceLimited ? Math.max(0, page.nativeWork ?? page.rowsRead) : Math.max(1, page.nativeWork ?? page.rowsRead));
    workCost += w;
    chargePayloadWork(cost, w, page.rowsRead, chargedPageBytes(page));
    if (resourceLimited && !hasUsableRow) {
      hitResourceLimit = true;
      break;
    }
    if (page.unavailable || page.row === null) continue;
    if (!hydratedSourceRowEligible(input, effectiveAsOf, page.row)) continue;
    const effectiveRow: SourceRootObserverRow = { ...page.row, content_complete: !resourceLimited && page.row.content_complete !== false };
    const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens);
    if (resourceLimited && added === 0) {
      hitResourceLimit = true;
      break;
    }
    if (added > 0) addedRootIds.push(effectiveRow.root_id);
    newlyCoveredBytes += added;
  }
  if (hitResourceLimit && addedRootIds.length === 0) {
    return { outcome: "resource_limited", workCost, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  return {
    outcome: "observed",
    workCost: Math.max(1, workCost),
    newlyCoveredBytes,
    addedRootIds,
    ...(hitResourceLimit ? { interruptedByResourceLimit: true } : {})
  };
}

function collectBridgeCandidateTargets(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "bridge_recall" }>,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
) {
  if (sourceEvidenceDisallowed(input)) {
    return { targets: [], workCost: 0, resourceLimited: false };
  }
  const query = gap.bridge_tokens.length > 0 ? gap.bridge_tokens.join(" ") : gap.query_hint;
  const targets: Array<{ root_kind: SourceEvidenceRootKind; root_id: string; source_version: string; content_digest: string; evidence_object_id: string | null }> = [];
  const seen = new Set<string>();
  const pushTarget = (t: (typeof targets)[number]) => {
    if (input.source_id !== undefined && t.root_id !== input.source_id) return;
    if (seen.has(t.root_id)) return;
    seen.add(t.root_id);
    targets.push(t);
  };
  let workCost = 0;
  let resourceLimited = false;
  const hydrateHold = MEMORY_PAYLOAD_READ_RESERVE;
  const availableBeforeNom = availableLoopWork(input, cost, finalizationReserve);
  if (availableBeforeNom <= hydrateHold || remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes) < 1) {
    return { targets: [], workCost: 0, resourceLimited: true };
  }
  const availableForNom = Math.max(0, availableBeforeNom - hydrateHold);
  const remBytesForNom = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (input.readers.nominateSources !== undefined && input.authorized_scopes !== undefined && availableForNom > 0 && remBytesForNom >= 1) {
    const nom = input.readers.nominateSources({
      workspaceId: input.workspace_id, query, authorizedScopes: input.authorized_scopes, funding: "request",
      ...(input.source_id === undefined ? {} : { sourceId: input.source_id }),
      budget: { work_units: Math.min(2048, availableForNom), memory_bytes: Math.min(65_536, remBytesForNom) }
    });
    const nomRes = nom.acquisition_resources ?? nom.result?.resources;
    const nomWork = Math.max(0, nomRes?.work ?? 0);
    const nomBytes = Math.max(0, nomRes?.native_bytes ?? 0, nomRes?.memory_bytes ?? 0);
    if (nomWork > 0 || nomBytes > 0) {
      cost.add("acquire", { budget_work: nomWork, native_visits: nomWork, native_bytes: nomBytes });
      if (nomWork > 0) cost.addFieldBudgetWork(nomWork);
      workCost += nomWork;
    }
    if (
      nom.result !== null &&
      (nom.result.accounting.resource_refused > 0 ||
        nom.result.resource_refusals.length > 0 ||
        nom.result.lexical.reason === "read_budget" ||
        nom.result.vector.reason === "read_budget")
    ) {
      resourceLimited = true;
    }
    for (const r of nom.admitted_roots ?? []) pushTarget(r);
    for (const r of nom.result?.nominations ?? []) {
      if (r.source.target.kind === "source_evidence") pushTarget(r.source.target);
    }
  }
  if (targets.length === 0 && !resourceLimited && input.readers.sourceRoots !== undefined) {
    const availableBeforeEnum = availableLoopWork(input, cost, finalizationReserve);
    const availableForEnum = Math.max(0, availableBeforeEnum - hydrateHold);
    const remBytesForEnum = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
    if (availableForEnum > 0 && remBytesForEnum >= 1) {
      const page = input.readers.sourceRoots({
        workspaceId: input.workspace_id, query, limit: 32, nativeLimit: 64, afterCursor: null,
        workLimit: availableForEnum, nativeByteLimit: remBytesForEnum
      });
      const srWork = Math.max(0, page.nativeWork ?? page.nativeVisits ?? page.rowsRead);
      chargePayloadWork(cost, srWork, page.rowsRead, chargedPageBytes(page), page.nativeVisits);
      workCost += srWork;
      if (page.resourceLimited === true && !page.unavailable) resourceLimited = true;
      const bridgeSet = new Set(gap.bridge_tokens.flatMap(tokenizeNeutral));
      for (const row of page.rows) {
        if (!hydratedSourceRowEligible(input, effectiveAsOf, row)) continue;
        if (bridgeSet.size > 0 && row.content !== undefined) {
          const docTokens = new Set(tokenizeNeutral(row.content));
          if (![...bridgeSet].some((tok) => docTokens.has(tok))) continue;
        }
        pushTarget({
          root_kind: row.kind, root_id: row.root_id, source_version: row.revision,
          content_digest: row.digest, evidence_object_id: row.evidence_object_id
        });
      }
    } else {
      resourceLimited = true;
    }
  }
  return { targets: targets.slice(0, 4), workCost, resourceLimited };
}

function upsertHydratedRowIntoPool(
  input: ConditionalFieldRecallRequest,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  row: SourceRootObserverRow,
  budgetMaxTokens: number
): number {
  const content = row.content ?? "";
  const clipped = Buffer.byteLength(content, "utf8") <= budgetMaxTokens
    ? content
    : Buffer.from(content, "utf8").subarray(0, budgetMaxTokens).toString("utf8");
  const startByte = row.content_start ?? 0;
  const clippedBytes = Buffer.byteLength(clipped, "utf8");
  const endByte = clipped !== content ? startByte + clippedBytes : (row.content_end ?? (startByte + clippedBytes));
  const isComplete = row.content_complete !== false && clipped === content;
  const existing = pool.byRoot.get(row.root_id);
  if (existing !== undefined) {
    if (existing.entry.target.kind === "source_evidence" &&
      (existing.entry.target.source_version !== row.revision || existing.entry.target.content_digest !== row.digest)) {
      throw new CoreError("CONFLICT", `Pin mismatch while hydrating root ${row.root_id}`);
    }
    return mergeChunkIntoSlot(existing, startByte, endByte, clipped, isComplete, row.role, budgetMaxTokens);
  }
  const entry = sourceIndexEntry({
    workspace_id: row.workspace_id,
    root_kind: row.kind,
    root_id: row.root_id,
    source_version: row.revision,
    content_digest: row.digest,
    evidence_object_id: row.evidence_object_id,
    association_milligrades: 500,
    ...(pool.templateEntry === undefined ? {} : {
      hypothesis_id: pool.templateEntry.hypothesis_id,
      program_state: pool.templateEntry.program_state,
      output_binding: pool.templateEntry.output_binding
    }),
    time_state: row.event_time ?? input.as_of
  });
  const target = entry.target;
  if (target.kind !== "source_evidence") return 0;
  const spannedEntry: IndexEntry = {
    ...entry,
    target: sourceRecallTarget({
      ...target,
      span: {
        content_start: startByte,
        content_end: endByte,
        retained_extent: row.retained_extent ?? "body",
        content_complete: isComplete,
        original_complete: row.original_complete ?? true
      }
    })
  };
  pool.byRoot.set(row.root_id, {
    entry: spannedEntry,
    preview: clipped,
    start_byte: startByte,
    end_byte: endByte,
    retained_extent: row.retained_extent ?? "body",
    content_complete: isComplete,
    original_complete: row.original_complete ?? true,
    metadata: sourceMetadataFrom(row, input.as_of, row.kind)
  });
  return Math.max(0, endByte - startByte);
}

function collectPinnedObservationTargets(
  input: ConditionalFieldRecallRequest,
  observations: readonly GroundedObservation[],
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  excludedPins: ReadonlySet<string> | undefined
) {
  const maxRequiredEndByPin = new Map<string, number>();
  for (const obs of observations) {
    const pKey = `${obs.root_id}\0${obs.source_version}\0${obs.content_digest}`;
    let maxEnd = Math.max(maxRequiredEndByPin.get(pKey) ?? 0, obs.mention_span.abs_end);
    for (const sp of obs.supporting_spans) maxEnd = Math.max(maxEnd, sp.abs_end);
    if (obs.temporal_reading.kind === "interval") maxEnd = Math.max(maxEnd, obs.temporal_reading.time_span.abs_end);
    maxRequiredEndByPin.set(pKey, maxEnd);
  }
  const maxTargets = Math.min(64, Math.max(16, input.budget.page_budget * 2));
  const targets: Array<{ root_id: string; source_version: string; content_digest: string; pinKey: string }> = [];
  const seen = new Set<string>();
  for (const obs of observations) {
    const pKey = `${obs.root_id}\0${obs.source_version}\0${obs.content_digest}`;
    if (seen.has(pKey) || excludedPins?.has(pKey) === true) continue;
    if (input.source_id !== undefined && obs.root_id !== input.source_id) continue;
    const slot = pool.byRoot.get(obs.root_id);
    if (slot !== undefined && slot.entry.target.kind === "source_evidence" &&
      slot.entry.target.source_version === obs.source_version && slot.entry.target.content_digest === obs.content_digest) {
      const reqEnd = maxRequiredEndByPin.get(pKey) ?? 0;
      if (slot.content_complete === true || (slot.start_byte <= 0 && slot.end_byte >= reqEnd)) continue;
    }
    seen.add(pKey);
    targets.push({ root_id: obs.root_id, source_version: obs.source_version, content_digest: obs.content_digest, pinKey: pKey });
    if (targets.length >= maxTargets) break;
  }
  return { targets, maxRequiredEndByPin };
}

/** Hydrates caller-submitted pinned observation roots absent from initialIndex while preserving repack & framing work. */
export function hydrateCallerPinnedObservations(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  observations: readonly GroundedObservation[];
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>;
  budgetMaxTokens: number;
  cost: RequestCostLedger;
  finalReserve: number;
  effectiveAsOf: string | undefined;
  excludedPins?: ReadonlySet<string>;
  releasedPreLoopNativeBytes?: number;
}>): Readonly<{ addedRootIds: string[]; newlyCoveredBytes: number; hitResourceLimit: boolean }> {
  const {
    input, observations, pool, budgetMaxTokens, cost, finalReserve, effectiveAsOf, excludedPins,
    releasedPreLoopNativeBytes = 0
  } = params;
  if (input.readers.sourceRoot === undefined || sourceEvidenceDisallowed(input)) {
    return { addedRootIds: [], newlyCoveredBytes: 0, hitResourceLimit: false };
  }
  const { targets, maxRequiredEndByPin } = collectPinnedObservationTargets(input, observations, pool, excludedPins);
  const addedRootIds: string[] = [];
  let newlyCoveredBytes = 0;
  let hitResourceLimit = false;
  for (const t of targets) {
    const existingSlot = pool.byRoot.get(t.root_id);
    if (existingSlot !== undefined && existingSlot.entry.target.kind === "source_evidence" &&
      existingSlot.entry.target.source_version === t.source_version && existingSlot.entry.target.content_digest === t.content_digest) {
      const reqEnd = maxRequiredEndByPin.get(t.pinKey) ?? 0;
      if (existingSlot.content_complete === true || (existingSlot.start_byte <= 0 && existingSlot.end_byte >= reqEnd)) continue;
    }
    const rem = availableLoopWork(input, cost, finalReserve);
    const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
    if (rem < 2 || remBytes < 1) {
      hitResourceLimit = true;
      break;
    }
    const readOffset = existingSlot !== undefined && existingSlot.start_byte === 0 && existingSlot.end_byte > 0 && !existingSlot.content_complete
      ? existingSlot.end_byte
      : 0;
    const readRoot = (rootKind: SourceEvidenceRootKind, workLimit: number, bytesLeft: number) =>
      input.readers.sourceRoot!({
        purpose: "payload", workspaceId: input.workspace_id, rootKind, rootId: t.root_id,
        revision: t.source_version, digest: t.content_digest, offset: readOffset,
        byteLimit: Math.min(16_384, budgetMaxTokens, bytesLeft),
        nativeByteLimit: Math.min(bytesLeft, Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))),
        workLimit
      });
    let page = readRoot("source_record", rem - 1, remBytes);
    let hasPrefix = !page.unavailable && page.row !== null && (page.row.content?.length ?? 0) > 0;
    let resourceLimited = page.resourceLimited === true && !page.unavailable;
    let work = hasPrefix ? Math.max(1, page.nativeWork ?? page.rowsRead) : (resourceLimited ? Math.max(0, page.nativeWork ?? page.rowsRead) : Math.max(1, page.nativeWork ?? page.rowsRead));
    chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
    if (resourceLimited && !hasPrefix) {
      hitResourceLimit = true;
      break;
    }
    if (page.row === null && !page.unavailable) {
      const remAfter = availableLoopWork(input, cost, finalReserve);
      const remBytesAfter = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
      if (remAfter < 2 || remBytesAfter < 1) {
        hitResourceLimit = true;
        break;
      }
      page = readRoot("evidence_capsule", remAfter - 1, remBytesAfter);
      hasPrefix = !page.unavailable && page.row !== null && (page.row.content?.length ?? 0) > 0;
      resourceLimited = page.resourceLimited === true && !page.unavailable;
      work = hasPrefix ? Math.max(1, page.nativeWork ?? page.rowsRead) : (resourceLimited ? Math.max(0, page.nativeWork ?? page.rowsRead) : Math.max(1, page.nativeWork ?? page.rowsRead));
      chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
      if (resourceLimited && !hasPrefix) {
        hitResourceLimit = true;
        break;
      }
    }
    if (page.unavailable || page.row === null || (page.row.content?.length ?? 0) === 0) continue;
    if (page.row.revision !== t.source_version || page.row.digest !== t.content_digest) continue;
    if (!hydratedSourceRowEligible(input, effectiveAsOf, page.row)) continue;
    const effectiveRow: SourceRootObserverRow = {
      ...page.row,
      content_complete: page.resourceLimited !== true && page.row.content_complete !== false
    };
    const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens);
    if (added > 0) addedRootIds.push(page.row.root_id);
    newlyCoveredBytes += added;
    if (page.resourceLimited === true) {
      const coveredEnd = page.row.content_end ?? ((page.row.content_start ?? readOffset) + Buffer.byteLength(page.row.content ?? "", "utf8"));
      const maxReq = maxRequiredEndByPin.get(t.pinKey) ?? 0;
      if (maxReq > coveredEnd && (input.task_evidence?.max_observation_steps ?? 0) === 0) {
        hitResourceLimit = true;
      }
    }
  }
  return { addedRootIds, newlyCoveredBytes, hitResourceLimit };
}
