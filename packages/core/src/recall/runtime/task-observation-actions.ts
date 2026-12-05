import {
  bridgeRecallQuery,
  normalizeObservationInstantToUtc,
  sourceGoldRootIdentity,
  sourceIndexNativeRootKey,
  sourceRecallTarget,
  type GapLegalAction,
  type IndexEntry,
  type PassageDirectoryAttribution,
  type RecallMemberIndexLine,
  type SourceEvidenceTarget,
  type SourceEvidenceRootKind
} from "@do-soul/alaya-protocol";
import { CoreError } from "../../shared/errors.js";
import type { SourceRootHydrateObserverPage, SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import { directoryOpeningWindow, tokenizeNeutral } from "../observation/task-gap-routing.js";
import { OBSERVATION_READ_PAGE_BYTES } from "../observation/task-action-cost-quote.js";
import { isSpanPhysicallyCovered, versionedPinKey, type MergedVersionedIntervalMap } from "../observation/physical-interval-coverage.js";
import { MEMORY_PAYLOAD_READ_RESERVE } from "./index-payload.js";
import type { ConditionalFieldRecallRequest } from "./recall-service-runner-types.js";
import type { RequestCostLedger } from "./request-cost-ledger.js";
import type { sourceNominationCoordinates } from "./source-delivery-prefix.js";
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
  outcome: "observed" | "empty" | "read_failed" | "resource_limited";
  workCost: number;
  /** Newly retained bytes in the action pool. Decoded delivery gain is settled separately. */
  newlyCoveredBytes: number;
  addedRootIds: string[];
  readonly interruptedByResourceLimit?: boolean;
}>;

type ActionPool = Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>;
const MAX_ADJACENT_POOL_ADMISSIONS = 4;

function noActionProgress(outcome: ActionExecutionOutcome["outcome"], workCost: number): ActionExecutionOutcome {
  return { outcome, workCost, newlyCoveredBytes: 0, addedRootIds: [] };
}

function payloadWork(page: Readonly<{ rowsRead: number; nativeWork?: number }>, resourceLimited: boolean): number {
  return Math.max(0, page.nativeWork ?? Math.max(resourceLimited ? 0 : 1, page.rowsRead));
}

function payloadResourceLimited(page: SourceRootHydrateObserverPage): boolean {
  return page.resourceLimited === true && !page.unavailable &&
    (page.contentWindowClipped !== true || (page.row?.content?.length ?? 0) === 0);
}

/** Dispatches one legal bounded observation action against snapshot-consistent ObserverReaders. */
export function executeGapAction(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  gap: GapLegalAction;
  pool: ActionPool;
  budgetMaxTokens: number;
  memberIndex?: readonly RecallMemberIndexLine[];
  directoryAttribution?: Readonly<Record<string, PassageDirectoryAttribution>>;
  cost: RequestCostLedger;
  finalizationReserve?: number;
  effectiveAsOf?: string;
  releasedPreLoopNativeBytes?: number;
  sourceNominationCoordinates?: ReturnType<typeof sourceNominationCoordinates>;
  discoveryCoverage?: MergedVersionedIntervalMap;
}>): ActionExecutionOutcome {
  const {
    input, gap, pool, budgetMaxTokens, memberIndex, directoryAttribution, cost,
    finalizationReserve = 0, effectiveAsOf = input.as_of, releasedPreLoopNativeBytes = 0
  } = params;
  if (gap.kind === "open_at") return executeOpenAt(input, gap, pool, budgetMaxTokens, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
  if (gap.kind === "adjacent_turns") return executeAdjacentTurns(input, gap, pool, budgetMaxTokens, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes, params.discoveryCoverage);
  if (gap.kind === "open_directory_entry") {
    const label = gap.target.label;
    const attribution = label === undefined ? undefined : directoryAttribution?.[label];
    return executeOpenDirectoryEntry(input, gap, pool, budgetMaxTokens, memberIndex, attribution, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes);
  }
  return executeBridgeRecall(input, gap, pool, budgetMaxTokens, cost, finalizationReserve, effectiveAsOf,
    releasedPreLoopNativeBytes, params.sourceNominationCoordinates);
}

function executeOpenAt(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "open_at" }>,
  pool: ActionPool,
  budgetMaxTokens: number,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
): ActionExecutionOutcome {
  if (input.readers.sourceRoot === undefined) {
    return noActionProgress("read_failed", 0);
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || remBytes < 1) {
    return noActionProgress("resource_limited", 0);
  }
  const slot = pool.byRoot.get(gap.root_id);
  const rootKind: SourceEvidenceRootKind = slot?.entry.target.kind === "source_evidence" ? slot.entry.target.root_kind : "source_record";
  const rev = gap.target.kind === "pinned_source" ? gap.target.source_version : slot?.entry.target.kind === "source_evidence" ? slot.entry.target.source_version : undefined;
  const dig = gap.target.kind === "pinned_source" ? gap.target.content_digest : slot?.entry.target.kind === "source_evidence" ? slot.entry.target.content_digest : undefined;
  const page = input.readers.sourceRoot({
    purpose: "payload", workspaceId: input.workspace_id, rootKind, rootId: gap.root_id,
    ...(rev === undefined ? {} : { revision: rev }), ...(dig === undefined ? {} : { digest: dig }),
    offset: gap.byte_offset, byteLimit: Math.min(OBSERVATION_READ_PAGE_BYTES, budgetMaxTokens, remBytes),
    nativeByteLimit: remBytes,
    workLimit: available
  });
  const resourceLimited = payloadResourceLimited(page);
  const work = payloadWork(page, resourceLimited);
  chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
  const row = page.row;
  if (page.unavailable || row === null || row.content === undefined || row.content.length === 0) {
    return noActionProgress(resourceLimited ? "resource_limited" : "read_failed", work);
  }
  if (!hydratedSourceRowEligible(input, effectiveAsOf, row)) {
    return noActionProgress("read_failed", work);
  }
  const effectiveRow = { ...row, content_start: row.content_start ?? gap.byte_offset, content_complete: !resourceLimited && row.content_complete !== false };
  const chunkText = row.content;
  const chunkStart = effectiveRow.content_start;
  const chunkEnd = effectiveRow.content_end ?? (chunkStart + Buffer.byteLength(chunkText, "utf8"));
  if (slot !== undefined) {
    if (slot.entry.target.kind === "source_evidence" &&
      (slot.entry.target.source_version !== effectiveRow.revision || slot.entry.target.content_digest !== effectiveRow.digest)) {
      throw new CoreError("CONFLICT", `Pin mismatch on open_at for root ${gap.root_id}`);
    }
    const newlyCoveredBytes = mergeChunkIntoSlot(slot, chunkStart, chunkEnd, chunkText, effectiveRow.content_complete !== false, effectiveRow.role, budgetMaxTokens);
    return actionProgress(work, newlyCoveredBytes, [gap.root_id], resourceLimited);
  }
  if (gap.target.kind === "pinned_source" &&
    (effectiveRow.revision !== gap.target.source_version || effectiveRow.digest !== gap.target.content_digest)) {
    return noActionProgress("read_failed", work);
  }
  const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens, gap.byte_offset);
  return actionProgress(work, added, added > 0 ? [effectiveRow.root_id] : [], resourceLimited);
}

function executeAdjacentTurns(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "adjacent_turns" }>,
  pool: ActionPool,
  budgetMaxTokens: number,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number,
  discoveryCoverage: MergedVersionedIntervalMap | undefined
): ActionExecutionOutcome {
  if (input.readers.adjacentSourceRoots === undefined) {
    return noActionProgress("read_failed", 0);
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || remBytes < 1) {
    return noActionProgress("resource_limited", 0);
  }
  const task = input.task_evidence;
  const operandPins = new Set(task?.observations.map((observation) => versionedPinKey(observation)));
  const isCovered = discoveryCoverage === undefined || task?.contract.declared_scope.scope_kind === "frozen_authorized_subset"
    ? undefined : (target: SourceEvidenceTarget, bodyBytes: number) => !operandPins.has(versionedPinKey(target)) &&
      isSpanPhysicallyCovered({ ...target, abs_start: 0, abs_end: bodyBytes }, discoveryCoverage);
  const page = input.readers.adjacentSourceRoots({
    workspaceId: input.workspace_id, rootId: gap.root_id, steps: gap.adjacent_turns,
    asOf: effectiveAsOf ?? input.as_of, byteLimit: Math.min(OBSERVATION_READ_PAGE_BYTES, budgetMaxTokens, remBytes),
    // The storage walk reserves native bytes for anchor, relation and neighbor reads.
    nativeByteLimit: remBytes,
    workLimit: available, authorizedScopes: input.authorized_scopes,
    ...(gap.adjacent_window === "byte_budget" ? { adjacentWindow: gap.adjacent_window, byteBudget: gap.byte_budget, maxWindowSteps: 4, isCovered } : {})
  });
  const resourceLimited = page.resourceLimited === true && !page.unavailable;
  const work = payloadWork(page, resourceLimited);
  chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
  if (page.unavailable) return noActionProgress("read_failed", work);
  if (page.rows.length === 0) return noActionProgress(resourceLimited ? "resource_limited" : "empty", work);
  const queryTokens = new Set(tokenizeNeutral(input.query_text));
  const ranked = page.rows.flatMap(({ row, step }, index) => {
    if (!row.content || !hydratedSourceRowEligible(input, effectiveAsOf, row)) return [];
    const matches = [...new Set(tokenizeNeutral(row.content))].filter((token) => queryTokens.has(token)).length;
    return [{ row, matches, step, index }];
  }).sort((a, b) => b.matches - a.matches || a.step - b.step || a.index - b.index);
  if (ranked.length === 0) {
    return noActionProgress(resourceLimited ? "resource_limited" : "read_failed", work);
  }
  const admitted = gap.adjacent_window === "byte_budget" ? ranked.slice(0, MAX_ADJACENT_POOL_ADMISSIONS) : ranked;
  let newlyCoveredBytes = 0;
  const addedRootIds: string[] = [];
  for (const { row } of admitted) {
    const added = upsertHydratedRowIntoPool(input, pool, row, budgetMaxTokens);
    if (added > 0) addedRootIds.push(row.root_id);
    newlyCoveredBytes += added;
  }
  return actionProgress(work, newlyCoveredBytes, addedRootIds, resourceLimited);
}

function executeOpenDirectoryEntry(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "open_directory_entry" }>,
  pool: ActionPool,
  budgetMaxTokens: number,
  memberIndex: readonly RecallMemberIndexLine[] | undefined,
  attribution: PassageDirectoryAttribution | undefined,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number
): ActionExecutionOutcome {
  const line = memberIndex?.find((l) => l.label === gap.target.label);
  const srcTarget = line?.source_target;
  if (srcTarget === undefined || input.readers.sourceRoot === undefined) {
    return noActionProgress("read_failed", 0);
  }
  const available = availableLoopWork(input, cost, finalizationReserve);
  const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  if (available < 1 || remBytes < 1) {
    return noActionProgress("resource_limited", 0);
  }
  const { start_byte: offset } = directoryOpeningWindow(attribution);
  const byteLimit = Math.min(OBSERVATION_READ_PAGE_BYTES, budgetMaxTokens, remBytes);
  const page = input.readers.sourceRoot({
    purpose: "payload", workspaceId: input.workspace_id, rootKind: srcTarget.root_kind, rootId: srcTarget.root_id,
    revision: srcTarget.source_version, digest: srcTarget.content_digest, evidenceObjectId: srcTarget.evidence_object_id,
    offset, byteLimit, nativeByteLimit: remBytes,
    workLimit: available
  });
  const resourceLimited = payloadResourceLimited(page);
  const row = page.row;
  const work = payloadWork(page, resourceLimited);
  chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
  if (page.unavailable || row === null || (row.content?.length ?? 0) === 0) {
    return noActionProgress(resourceLimited ? "resource_limited" : "read_failed", work);
  }
  if (!rowMatchesTarget(row, srcTarget, input.workspace_id) || !hydratedSourceRowEligible(input, effectiveAsOf, row)) {
    return noActionProgress("read_failed", work);
  }
  const effectiveRow = { ...row, content_start: row.content_start ?? offset, content_complete: !resourceLimited && row.content_complete !== false };
  const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens, offset, byteLimit);
  return actionProgress(work, added, added > 0 ? [effectiveRow.root_id] : [], resourceLimited);
}

function actionProgress(workCost: number, newlyCoveredBytes: number, addedRootIds: string[], resourceLimited: boolean): ActionExecutionOutcome {
  if (resourceLimited && newlyCoveredBytes === 0) return noActionProgress("resource_limited", workCost);
  return { outcome: "observed", workCost, newlyCoveredBytes, addedRootIds, ...(resourceLimited ? { interruptedByResourceLimit: true } : {}) };
}

type BridgeTarget = SourceEvidenceTarget & Readonly<{
  opening_span?: readonly [number, number];
  lexical: boolean;
  sourceId?: string | null;
  recordedAt?: string | null;
}>;

function bridgeFamily(target: BridgeTarget): string {
  const session = /^host-session:[^:]+(?=:r\d+$)/u.exec(target.sourceId ?? target.root_id)?.[0];
  const recorded = target.recordedAt == null ? undefined : normalizeObservationInstantToUtc(target.recordedAt);
  return session ?? (recorded === undefined ? target.root_id : `day:${recorded.slice(0, 10)}`);
}

function diverseBridgeReads(reads: readonly { target: BridgeTarget; offset: number }[]) {
  const selected: typeof reads[number][] = [];
  const families = new Set<string>();
  for (const lexical of [true, false]) {
    const deferred: typeof reads[number][] = [];
    for (const read of reads) {
      if (selected.length === 4) return selected;
      if (read.target.lexical !== lexical) continue;
      const family = bridgeFamily(read.target);
      if (families.has(family)) deferred.push(read);
      else {
        families.add(family);
        selected.push(read);
      }
    }
    selected.push(...deferred.slice(0, 4 - selected.length));
  }
  return selected;
}

function rowMatchesTarget(row: SourceRootObserverRow, target: Pick<SourceEvidenceTarget,
  "root_kind" | "root_id" | "source_version" | "content_digest">, workspaceId: string): boolean {
  return row.workspace_id === workspaceId && row.kind === target.root_kind && row.root_id === target.root_id &&
    row.revision === target.source_version && row.digest === target.content_digest;
}

function novelBridgeOffset(slot: PoolSlot | undefined, target: BridgeTarget): number | undefined {
  if (slot === undefined) return target.opening_span?.[0] ?? 0;
  if (target.opening_span === undefined) return undefined;
  let [offset, end] = target.opening_span;
  const spans = [slot, ...(slot.extra_fragments ?? [])].sort((a, b) => a.start_byte - b.start_byte);
  for (const span of spans) {
    if (span.start_byte > offset) break;
    offset = Math.max(offset, span.end_byte);
    if (offset >= end) return undefined;
  }
  return offset;
}

function executeBridgeRecall(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "bridge_recall" }>,
  pool: ActionPool,
  budgetMaxTokens: number,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number,
  coordinates: ReturnType<typeof sourceNominationCoordinates> | undefined
): ActionExecutionOutcome {
  if (sourceEvidenceDisallowed(input)) return noActionProgress("read_failed", 0);
  const collected = collectBridgeCandidateTargets(input, gap, cost, finalizationReserve, effectiveAsOf, releasedPreLoopNativeBytes, coordinates);
  const reads = diverseBridgeReads(collected.targets.flatMap(target => {
    const offset = novelBridgeOffset(pool.byRoot.get(target.root_id), target);
    return offset === undefined ? [] : [{ target, offset }];
  }));
  if (reads.length === 0) {
    return noActionProgress(collected.resourceLimited ? "resource_limited" : collected.exhaustive ? "empty" : "read_failed", collected.workCost);
  }
  if (input.readers.sourceRoot === undefined) return noActionProgress("read_failed", collected.workCost);
  let newlyCoveredBytes = 0;
  let workCost = collected.workCost;
  let hitResourceLimit = collected.resourceLimited;
  let observed = false;
  const addedRootIds: string[] = [];
  for (const { target, offset } of reads) {
    const rem = availableLoopWork(input, cost, finalizationReserve);
    const remBytes = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
    const hydrateAvail = addedRootIds.length > 0 ? rem - 1 : rem;
    if (hydrateAvail < 1 || remBytes < 1) {
      hitResourceLimit = true;
      break;
    }
    const page = input.readers.sourceRoot({
      purpose: "payload", workspaceId: input.workspace_id, rootKind: target.root_kind, rootId: target.root_id,
      revision: target.source_version, digest: target.content_digest, evidenceObjectId: target.evidence_object_id,
      offset, byteLimit: Math.min(OBSERVATION_READ_PAGE_BYTES, budgetMaxTokens, remBytes),
      nativeByteLimit: remBytes,
      workLimit: hydrateAvail
    });
    const resourceLimited = payloadResourceLimited(page);
    const work = payloadWork(page, resourceLimited);
    workCost += work;
    chargePayloadWork(cost, work, page.rowsRead, chargedPageBytes(page));
    hitResourceLimit ||= resourceLimited;
    const row = page.row;
    if (!page.unavailable && row !== null && (row.content?.length ?? 0) > 0 &&
        rowMatchesTarget(row, target, input.workspace_id) && hydratedSourceRowEligible(input, effectiveAsOf, row)) {
      observed = true;
      const effectiveRow = { ...row, content_start: row.content_start ?? offset, content_complete: !resourceLimited && row.content_complete !== false };
      const added = upsertHydratedRowIntoPool(input, pool, effectiveRow, budgetMaxTokens, offset);
      if (added > 0) {
        addedRootIds.push(row.root_id);
        newlyCoveredBytes += added;
      }
    }
    if (resourceLimited) break;
  }
  if (!observed && !hitResourceLimit) return noActionProgress("read_failed", workCost);
  return actionProgress(workCost, newlyCoveredBytes, addedRootIds, hitResourceLimit);
}

function collectBridgeCandidateTargets(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "bridge_recall" }>,
  cost: RequestCostLedger,
  finalizationReserve: number,
  effectiveAsOf: string | undefined,
  releasedPreLoopNativeBytes: number,
  coordinates: ReturnType<typeof sourceNominationCoordinates> | undefined
) {
  const query = bridgeRecallQuery(gap);
  const targets: BridgeTarget[] = [];
  const seen = new Set<string>();
  const pushTarget = (t: (typeof targets)[number]) => {
    if (t.workspace_id !== input.workspace_id || (input.source_id !== undefined && t.root_id !== input.source_id)) return;
    if (seen.has(t.root_id)) return;
    seen.add(t.root_id);
    targets.push(t);
  };
  let workCost = 0;
  let resourceLimited = false;
  let exhaustive = false;
  const hydrateHold = MEMORY_PAYLOAD_READ_RESERVE;
  const availableBeforeNom = availableLoopWork(input, cost, finalizationReserve);
  if (availableBeforeNom <= hydrateHold || remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes) < 1) {
    return { targets, workCost, resourceLimited: true, exhaustive };
  }
  const availableForNom = Math.max(0, availableBeforeNom - hydrateHold);
  const remBytesForNom = remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes);
  const BRIDGE_STEP_WORK_CAP = 131_072;
  const BRIDGE_STEP_MEMORY_CAP = 4_194_304;
  if (input.readers.nominateSources !== undefined && input.authorized_scopes !== undefined && availableForNom > 0 && remBytesForNom >= 1) {
    const slicedByStepCap = availableForNom > BRIDGE_STEP_WORK_CAP || remBytesForNom > BRIDGE_STEP_MEMORY_CAP;
    const nom = input.readers.nominateSources({
      workspaceId: input.workspace_id, query, authorizedScopes: input.authorized_scopes, funding: "request",
      ...coordinates,
      ...(input.source_id === undefined ? {} : { sourceId: input.source_id }),
      budget: { work_units: Math.min(BRIDGE_STEP_WORK_CAP, availableForNom), memory_bytes: Math.min(BRIDGE_STEP_MEMORY_CAP, remBytesForNom) }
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
    const nominations = nom.result?.nominations ?? [];
    const nominationsByRoot = new Map(nominations.map((r) => [sourceIndexNativeRootKey(r.source), r]));
    for (const r of nom.admitted_roots ?? []) {
      const rootKey = sourceGoldRootIdentity(r);
      const opening_span = openingByRoot.get(rootKey) ?? openingByRoot.get(r.root_id);
      const nomination = nominationsByRoot.get(rootKey);
      pushTarget({ ...r, opening_span, lexical: (nomination?.lexical.length ?? 0) > 0, sourceId: nomination?.source.source_id });
    }
    // Prefer lexical-matching bridge targets ahead of vector-only candidates so exact
    // bridge witnesses are neither crowded out of the hydration cap nor outranked by distractors.
    for (const lexicalOnly of [true, false] as const) {
      for (const r of nominations) {
        if ((r.lexical.length > 0) !== lexicalOnly) continue;
        if (r.source.target.kind === "source_evidence") {
          const opening_span = openingByRoot.get(sourceIndexNativeRootKey(r.source)) ?? openingByRoot.get(r.source.target.root_id);
          pushTarget({ ...r.source.target, opening_span, lexical: lexicalOnly, sourceId: r.source.source_id });
        }
      }
    }
    if (nom.result !== null) {
      const nomLimited = nom.result.accounting.resource_refused > 0 || nom.result.resource_refusals.length > 0 ||
        nom.result.lexical.reason === "read_budget" || nom.result.vector.reason === "read_budget";
      const requestBudgetRemains = availableLoopWork(input, cost, finalizationReserve) > hydrateHold
        && remainingLoopMemoryBytes(input, cost, releasedPreLoopNativeBytes) >= 1;
      // Hitting only the artificial per-step bridge slice cap while request budget remains
      // and targets were found must not permanently halt the remaining observation steps.
      resourceLimited = nomLimited && (!slicedByStepCap || targets.length === 0 || !requestBudgetRemains);
      exhaustive = nom.result.completion === "complete";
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
      exhaustive = false;
      if (!page.unavailable) {
        const bridgeSet = new Set(tokenizeNeutral(query));
        for (const row of page.rows) {
          if (!hydratedSourceRowEligible(input, effectiveAsOf, row)) continue;
          if (row.content === undefined || !tokenizeNeutral(row.content).some(token => bridgeSet.has(token))) continue;
          pushTarget({ ...sourceRecallTarget({
            workspace_id: row.workspace_id, root_kind: row.kind, root_id: row.root_id, source_version: row.revision,
            content_digest: row.digest, evidence_object_id: row.evidence_object_id
          }), lexical: true, recordedAt: row.event_time });
        }
        resourceLimited = page.resourceLimited === true;
        exhaustive = !page.truncated && !resourceLimited;
      }
    } else {
      resourceLimited = true;
    }
  }
  return { targets, workCost, resourceLimited, exhaustive };
}
