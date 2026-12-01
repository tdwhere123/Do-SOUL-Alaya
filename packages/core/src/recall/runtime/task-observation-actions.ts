import {
  sourceGoldRootIdentity,
  sourceIndexNativeRootKey,
  sourceRecallTarget,
  type GapLegalAction,
  type IndexEntry,
  type RecallMemberIndexLine,
  type SourceEvidenceRootKind
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import type { SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import { tokenizeNeutral } from "../observation/task-gap-routing.js";
import { MEMORY_PAYLOAD_READ_RESERVE } from "./index-payload.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import {
  availableLoopWork,
  chargedPageBytes,
  chargePayloadWork,
  hydratedSourceRowEligible,
  mergeChunkIntoSlot,
  remainingLoopMemoryBytes,
  sourceEvidenceDisallowed,
  upsertHydratedRowIntoPool,
  type PoolSlot
} from "./task-pinned-hydration.js";

export type { PoolSlot } from "./task-pinned-hydration.js";

export type ActionExecutionOutcome = Readonly<{
  outcome: "observed" | "read_failed" | "resource_limited";
  workCost: number;
  newlyCoveredBytes: number;
  addedRootIds: string[];
  readonly interruptedByResourceLimit?: boolean;
}>;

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

function slotCoversSpan(slot: PoolSlot, start: number, end: number): boolean {
  if (slot.start_byte <= start && slot.end_byte >= end) return true;
  return (slot.extra_fragments ?? []).some((f) => f.start_byte <= start && f.end_byte >= end);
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
    const existing = pool.byRoot.get(t.root_id);
    if (existing !== undefined && (t.opening_span === undefined || slotCoversSpan(existing, t.opening_span[0], t.opening_span[1]))) {
      continue;
    }
    const rem = availableLoopWork(input, cost, finalizationReserve);
    const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
    const hydrateAvail = addedRootIds.length > 0 ? rem - 1 : rem;
    if (hydrateAvail < 1 || remBytes < 1) {
      hitResourceLimit = true;
      break;
    }
    const offset = existing !== undefined
      ? t.opening_span![0]
      : (t.opening_span !== undefined ? t.opening_span[0] : 0);
    const page = input.readers.sourceRoot({
      purpose: "payload", workspaceId: input.workspace_id, rootKind: t.root_kind, rootId: t.root_id,
      revision: t.source_version, digest: t.content_digest, evidenceObjectId: t.evidence_object_id,
      offset, byteLimit: Math.min(16_384, budgetMaxTokens, remBytes),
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
    let added = 0;
    if (existing !== undefined) {
      if (effectiveRow.content === undefined || effectiveRow.content.length === 0) continue;
      if (existing.entry.target.kind === "source_evidence" &&
        (existing.entry.target.source_version !== effectiveRow.revision || existing.entry.target.content_digest !== effectiveRow.digest)) {
        throw new CoreError("CONFLICT", `Pin mismatch on bridge_recall for root ${t.root_id}`);
      }
      const chunkText = effectiveRow.content;
      const chunkStart = effectiveRow.content_start ?? offset;
      const chunkEnd = effectiveRow.content_end ?? (chunkStart + Buffer.byteLength(chunkText, "utf8"));
      added = mergeChunkIntoSlot(existing, chunkStart, chunkEnd, chunkText, effectiveRow.content_complete !== false, effectiveRow.role, budgetMaxTokens);
    } else {
      added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens, offset);
    }
    if (resourceLimited && added === 0) {
      hitResourceLimit = true;
      break;
    }
    if (added > 0) addedRootIds.push(existing !== undefined ? t.root_id : effectiveRow.root_id);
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
  const proposal = input.interpretation_proposal;
  const evidenceConditions = proposal?.evidence_conditions;
  const targets: Array<{
    root_kind: SourceEvidenceRootKind; root_id: string; source_version: string;
    content_digest: string; evidence_object_id: string | null; opening_span?: readonly [number, number];
  }> = [];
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
      ...(proposal?.question_time === undefined ? {} : { questionTime: proposal.question_time }),
      ...(evidenceConditions === undefined ? {} : { evidenceConditions }),
      ...(proposal?.evidence_relation === undefined ? {} : { evidenceRelation: proposal.evidence_relation }),
      ...(input.source_id === undefined ? {} : { sourceId: input.source_id }),
      budget: { work_units: Math.min(131_072, availableForNom), memory_bytes: Math.min(4_194_304, remBytesForNom) }
    });
    const nomRes = nom.acquisition_resources ?? nom.result?.resources;
    const nomWork = Math.max(0, nomRes?.work ?? 0);
    const nomBytes = Math.max(0, nomRes?.native_bytes ?? 0, nomRes?.memory_bytes ?? 0);
    if (nomWork > 0 || nomBytes > 0) {
      cost.add("acquire", { budget_work: nomWork, native_visits: nomWork, native_bytes: nomBytes });
      if (nomWork > 0) cost.addFieldBudgetWork(nomWork);
      workCost += nomWork;
    }
    const openingByRoot = new Map<string, readonly [number, number]>();
    const assoc = nom.association;
    if (assoc !== undefined) {
      assoc.roots.forEach((rootKey, idx) => {
        const opening = assoc.openings?.[idx];
        const fallbackSpan = assoc.spans?.[idx]?.find((s): s is readonly [number, number] => s !== null);
        const span = opening != null
          ? (opening.statement !== null ? opening.span : (fallbackSpan ?? (opening.span[0] > 0 ? opening.span : undefined)))
          : fallbackSpan;
        if (span !== undefined && span[1] > span[0]) openingByRoot.set(rootKey, span);
      });
    }
    for (const r of nom.admitted_roots ?? []) {
      const opening_span = openingByRoot.get(sourceGoldRootIdentity(r)) ?? openingByRoot.get(r.root_id);
      pushTarget(opening_span === undefined ? r : { ...r, opening_span });
    }
    for (const r of nom.result?.nominations ?? []) {
      if (r.source.target.kind === "source_evidence") {
        const opening_span = openingByRoot.get(sourceIndexNativeRootKey(r.source)) ?? openingByRoot.get(r.source.target.root_id);
        pushTarget(opening_span === undefined ? r.source.target : { ...r.source.target, opening_span });
      }
    }
    if (
      targets.length === 0 &&
      nom.result !== null &&
      (nom.result.accounting.resource_refused > 0 ||
        nom.result.resource_refusals.length > 0 ||
        nom.result.lexical.reason === "read_budget" ||
        nom.result.vector.reason === "read_budget")
    ) {
      resourceLimited = true;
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
      const bridgeSet = new Set(tokenizeNeutral(query));
      for (const row of page.rows) {
        if (!hydratedSourceRowEligible(input, effectiveAsOf, row)) continue;
        if (row.content === undefined || !tokenizeNeutral(row.content).some(token => bridgeSet.has(token))) continue;
        pushTarget({
          root_kind: row.kind, root_id: row.root_id, source_version: row.revision,
          content_digest: row.digest, evidence_object_id: row.evidence_object_id
        });
      }
      if (page.resourceLimited === true && !page.unavailable) resourceLimited = true;
    } else if (targets.length === 0) {
      resourceLimited = true;
    }
  }
  return { targets: targets.slice(0, 4), workCost, resourceLimited };
}
