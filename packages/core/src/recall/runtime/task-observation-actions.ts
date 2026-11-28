import {
  sourceIndexEntry,
  sourceRecallTarget,
  type GapLegalAction,
  type IndexEntry,
  type RecallMemberIndexLine,
  type SourceEvidenceRootKind
} from "@do-soul/alaya-protocol";
import type { SourceRootObserverRow } from "../conditional-field/observers/observe-ports.js";
import { tokenizeNeutral } from "../observation/task-gap-routing.js";
import { sourceMetadataFrom } from "./index-payload.js";
import type { PassageItemEnrichment } from "./passage-match-enrichment.js";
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
  outcome: "observed" | "read_failed";
  workCost: number;
  newlyCoveredBytes: number;
  addedRootIds: string[];
}>;

/** Computes remaining work budget on RequestCostLedger from budgeted work minus spent phases. */
export function remainingRequestWorkUnits(input: ConditionalFieldRecallRequest, cost: RequestCostLedger): number {
  const snapshot = cost.snapshot();
  const spent = Object.values(snapshot.phases).reduce((sum, ph) => sum + (ph?.budget_work ?? 0), 0);
  return Math.max(0, input.budget.work_units - Math.trunc(spent));
}

/** Dispatches one legal bounded observation action against snapshot-consistent ObserverReaders. */
export function executeGapAction(params: Readonly<{
  input: ConditionalFieldRecallRequest;
  gap: GapLegalAction;
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>;
  budgetMaxTokens: number;
  memberIndex?: readonly RecallMemberIndexLine[];
  cost: RequestCostLedger;
}>): ActionExecutionOutcome {
  const { input, gap, pool, budgetMaxTokens, memberIndex, cost } = params;
  if (gap.kind === "open_at") return executeOpenAt(input, gap, pool, budgetMaxTokens, cost);
  if (gap.kind === "adjacent_turns") return executeAdjacentTurns(input, gap, pool, budgetMaxTokens, cost);
  if (gap.kind === "open_directory_entry") return executeOpenDirectoryEntry(input, gap, pool, budgetMaxTokens, memberIndex, cost);
  return executeBridgeRecall(input, gap, pool, budgetMaxTokens, cost);
}

function executeOpenAt(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "open_at" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot> }>,
  budgetMaxTokens: number,
  cost: RequestCostLedger
): ActionExecutionOutcome {
  if (input.readers.sourceRoot === undefined) return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  const slot = pool.byRoot.get(gap.root_id);
  const rootKind: SourceEvidenceRootKind = slot?.entry.target.kind === "source_evidence" ? slot.entry.target.root_kind : "source_record";
  const rev = gap.target.kind === "pinned_source" ? gap.target.source_version : slot?.entry.target.kind === "source_evidence" ? slot.entry.target.source_version : undefined;
  const dig = gap.target.kind === "pinned_source" ? gap.target.content_digest : slot?.entry.target.kind === "source_evidence" ? slot.entry.target.content_digest : undefined;
  const page = input.readers.sourceRoot({
    purpose: "payload", workspaceId: input.workspace_id, rootKind, rootId: gap.root_id,
    ...(rev === undefined ? {} : { revision: rev }), ...(dig === undefined ? {} : { digest: dig }),
    offset: gap.byte_offset, byteLimit: Math.min(16_384, budgetMaxTokens), nativeByteLimit: Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))
  });
  const work = Math.max(1, page.nativeWork ?? page.rowsRead);
  cost.add("payload", { native_visits: work, native_rows: page.rowsRead, native_bytes: page.bytesRead });
  if (page.unavailable || page.row?.content === undefined) return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  const chunkText = page.row.content;
  const chunkStart = page.row.content_start ?? gap.byte_offset;
  const chunkEnd = page.row.content_end ?? (chunkStart + Buffer.byteLength(chunkText, "utf8"));
  if (slot !== undefined) {
    const newlyCoveredBytes = mergeChunkIntoSlot(slot, chunkStart, chunkEnd, chunkText, page.row.content_complete !== false, page.row.role, budgetMaxTokens);
    return { outcome: "observed", workCost: work, newlyCoveredBytes, addedRootIds: [gap.root_id] };
  }
  return { outcome: "observed", workCost: work, newlyCoveredBytes: chunkEnd - chunkStart, addedRootIds: [] };
}

function mergeChunkIntoSlot(
  slot: PoolSlot, chunkStart: number, chunkEnd: number, chunkText: string, chunkComplete: boolean, role: string | undefined, budgetMaxTokens: number
): number {
  const prevSpan = slot.end_byte - slot.start_byte;
  if (chunkStart <= slot.end_byte && chunkEnd >= slot.start_byte && Math.max(slot.end_byte, chunkEnd) - Math.min(slot.start_byte, chunkStart) <= budgetMaxTokens) {
    const newStart = Math.min(slot.start_byte, chunkStart);
    const newEnd = Math.max(slot.end_byte, chunkEnd);
    const mergedText = stitchUtf8Slices(slot.start_byte, slot.preview, chunkStart, chunkText);
    if (mergedText !== undefined && Buffer.byteLength(mergedText, "utf8") <= budgetMaxTokens) {
      slot.preview = mergedText;
      slot.start_byte = newStart;
      slot.end_byte = newEnd;
      slot.content_complete = slot.content_complete || chunkComplete;
      if (slot.entry.target.kind === "source_evidence") {
        slot.entry = { ...slot.entry, target: sourceRecallTarget({ ...slot.entry.target, span: { content_start: newStart, content_end: newEnd, retained_extent: slot.retained_extent, content_complete: slot.content_complete, original_complete: slot.original_complete } }) };
      }
      return Math.max(0, (newEnd - newStart) - prevSpan);
    }
  }
  const existing = slot.extra_fragments ?? [];
  if (!existing.some((f) => f.start_byte === chunkStart && f.end_byte === chunkEnd)) {
    slot.extra_fragments = [...existing, { start_byte: chunkStart, end_byte: chunkEnd, text: chunkText, content_complete: chunkComplete, ...(role === undefined ? {} : { recorded_role: role }) }];
  }
  return Math.max(0, chunkEnd - chunkStart);
}

function stitchUtf8Slices(startA: number, textA: string, startB: number, textB: string): string | undefined {
  const bufA = Buffer.from(textA, "utf8"), bufB = Buffer.from(textB, "utf8");
  const endA = startA + bufA.length, endB = startB + bufB.length;
  if (startB > endA || startA > endB) return undefined;
  const minS = Math.min(startA, startB), maxE = Math.max(endA, endB);
  const out = Buffer.alloc(maxE - minS);
  bufA.copy(out, startA - minS);
  bufB.copy(out, startB - minS);
  return out.toString("utf8");
}

function executeAdjacentTurns(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "adjacent_turns" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  budgetMaxTokens: number,
  cost: RequestCostLedger
): ActionExecutionOutcome {
  if (input.readers.adjacentSourceRoots === undefined) return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  const page = input.readers.adjacentSourceRoots({
    workspaceId: input.workspace_id, rootId: gap.root_id, steps: gap.adjacent_turns,
    asOf: input.as_of, byteLimit: Math.min(16_384, budgetMaxTokens), authorizedScopes: input.authorized_scopes
  });
  cost.add("payload", { native_visits: Math.max(1, page.rowsRead), native_rows: page.rowsRead, native_bytes: page.bytesRead });
  if (page.unavailable || page.rows.length === 0) return { outcome: "read_failed", workCost: Math.max(1, page.rowsRead), newlyCoveredBytes: 0, addedRootIds: [] };
  let newlyCoveredBytes = 0;
  const addedRootIds: string[] = [];
  for (const adj of page.rows) {
    const added = upsertHydratedRowIntoPool(input, pool, adj.row, budgetMaxTokens);
    if (added > 0) addedRootIds.push(adj.row.root_id);
    newlyCoveredBytes += added;
  }
  return { outcome: "observed", workCost: Math.max(1, page.rowsRead), newlyCoveredBytes, addedRootIds };
}

function executeOpenDirectoryEntry(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "open_directory_entry" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  budgetMaxTokens: number,
  memberIndex: readonly RecallMemberIndexLine[] | undefined,
  cost: RequestCostLedger
): ActionExecutionOutcome {
  const line = memberIndex?.find((l) => l.label === gap.target.label);
  const srcTarget = line?.source_target;
  if (srcTarget === undefined || input.readers.sourceRoot === undefined) {
    return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  const page = input.readers.sourceRoot({
    purpose: "payload", workspaceId: input.workspace_id, rootKind: srcTarget.root_kind, rootId: srcTarget.root_id,
    revision: srcTarget.source_version, digest: srcTarget.content_digest, evidenceObjectId: srcTarget.evidence_object_id,
    offset: 0, byteLimit: Math.min(16_384, budgetMaxTokens), nativeByteLimit: Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))
  });
  const work = Math.max(1, page.nativeWork ?? page.rowsRead);
  cost.add("payload", { native_visits: work, native_rows: page.rowsRead, native_bytes: page.bytesRead });
  if (page.unavailable || page.row === null) return { outcome: "read_failed", workCost: work, newlyCoveredBytes: 0, addedRootIds: [] };
  const added = upsertHydratedRowIntoPool(input, pool, page.row, budgetMaxTokens);
  return { outcome: "observed", workCost: work, newlyCoveredBytes: added, addedRootIds: added > 0 ? [page.row.root_id] : [] };
}

function executeBridgeRecall(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "bridge_recall" }>,
  pool: Readonly<{ byRoot: Map<string, PoolSlot>; templateEntry?: IndexEntry }>,
  budgetMaxTokens: number,
  cost: RequestCostLedger
): ActionExecutionOutcome {
  const candidateTargets = collectBridgeCandidateTargets(input, gap, cost);
  if (candidateTargets.length === 0 || input.readers.sourceRoot === undefined) {
    return { outcome: "read_failed", workCost: 1, newlyCoveredBytes: 0, addedRootIds: [] };
  }
  let newlyCoveredBytes = 0, workCost = 1;
  const addedRootIds: string[] = [];
  for (const t of candidateTargets) {
    if (pool.byRoot.has(t.root_id)) continue;
    const page = input.readers.sourceRoot({
      purpose: "payload", workspaceId: input.workspace_id, rootKind: t.root_kind, rootId: t.root_id,
      revision: t.source_version, digest: t.content_digest, evidenceObjectId: t.evidence_object_id,
      offset: 0, byteLimit: Math.min(16_384, budgetMaxTokens), nativeByteLimit: Math.min(32_768, Math.max(12_288, budgetMaxTokens * 2))
    });
    const w = Math.max(1, page.nativeWork ?? page.rowsRead);
    workCost += w;
    cost.add("payload", { native_visits: w, native_rows: page.rowsRead, native_bytes: page.bytesRead });
    if (page.unavailable || page.row === null) continue;
    if (input.authorized_scopes !== null && input.authorized_scopes !== undefined
      && page.row.scope_class !== undefined && !input.authorized_scopes.includes(page.row.scope_class)) continue;
    const added = upsertHydratedRowIntoPool(input, pool, page.row, budgetMaxTokens);
    if (added > 0) addedRootIds.push(page.row.root_id);
    newlyCoveredBytes += added;
  }
  return { outcome: "observed", workCost, newlyCoveredBytes, addedRootIds };
}

function collectBridgeCandidateTargets(
  input: ConditionalFieldRecallRequest,
  gap: Extract<GapLegalAction, { kind: "bridge_recall" }>,
  cost: RequestCostLedger
) {
  const query = gap.bridge_tokens.length > 0 ? gap.bridge_tokens.join(" ") : gap.query_hint;
  const targets: Array<{ root_kind: SourceEvidenceRootKind; root_id: string; source_version: string; content_digest: string; evidence_object_id: string | null }> = [];
  const seen = new Set<string>();
  const pushTarget = (t: (typeof targets)[number]) => {
    if (seen.has(t.root_id)) return;
    seen.add(t.root_id);
    targets.push(t);
  };
  if (input.readers.nominateSources !== undefined && input.authorized_scopes !== undefined) {
    const nom = input.readers.nominateSources({
      workspaceId: input.workspace_id, query, authorizedScopes: input.authorized_scopes,
      budget: { work_units: Math.max(64, Math.min(2048, remainingRequestWorkUnits(input, cost))), memory_bytes: 65_536 }
    });
    for (const r of nom.admitted_roots ?? []) pushTarget(r);
    for (const r of nom.result?.nominations ?? []) {
      if (r.source.target.kind === "source_evidence") pushTarget(r.source.target);
    }
  }
  if (input.readers.sourceRoots !== undefined) {
    const page = input.readers.sourceRoots({ workspaceId: input.workspace_id, query, limit: 32, nativeLimit: 64, afterCursor: null });
    cost.add("payload", { native_visits: page.nativeVisits, native_rows: page.rowsRead, native_bytes: page.bytesRead });
    const bridgeSet = new Set(gap.bridge_tokens.flatMap(tokenizeNeutral));
    for (const row of page.rows) {
      if (input.authorized_scopes !== null && input.authorized_scopes !== undefined
        && row.scope_class !== undefined && !input.authorized_scopes.includes(row.scope_class)) continue;
      if (bridgeSet.size > 0 && row.content !== undefined) {
        const docTokens = new Set(tokenizeNeutral(row.content));
        if (![...bridgeSet].some((tok) => docTokens.has(tok))) continue;
      }
      pushTarget({
        root_kind: row.kind, root_id: row.root_id, source_version: row.revision,
        content_digest: row.digest, evidence_object_id: row.evidence_object_id
      });
    }
  }
  return targets.slice(0, 4);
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
  const endByte = row.content_end ?? (startByte + Buffer.byteLength(clipped, "utf8"));
  const existing = pool.byRoot.get(row.root_id);
  if (existing !== undefined) {
    return mergeChunkIntoSlot(existing, startByte, endByte, clipped, row.content_complete !== false, row.role, budgetMaxTokens);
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
        content_complete: row.content_complete !== false,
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
    content_complete: row.content_complete !== false,
    original_complete: row.original_complete ?? true,
    metadata: sourceMetadataFrom(row, input.as_of, row.kind)
  });
  return Math.max(0, endByte - startByte);
}
