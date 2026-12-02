import { isSpanPhysicallyCovered, mergeVersionedPhysicalIntervals, versionedPinKey } from "@do-soul/alaya-core";
import {
  GapLegalActionSchema, PassageSourceDisclosureSchema, RecallLabelSchema, SemanticStatusSchema, SourceDisclosureSchema,
  TaskObservationGapSchema, bridgeRecallQuery, sourceDisclosure,
  type GapLegalAction, type PhysicalByteInterval, type PremiseGoal
} from "@do-soul/alaya-protocol";
import {
  CONTINUATION_BYTE_BUDGET, openTrackedPublicQaPointer, openedPointerRootId, parseCleanSourceTarget,
  type PublicQaPointerAcquisition, type SkipPublicQaCandidate
} from "./qa-public-acquisition.js";
import { asPublicRecord, collectOpenPointerRows, collectPublicRecallRows, collectResponseRows, sourceTargetOf } from "./qa-public-recall.js";
import { projectReaderSourceRow, receiptExposureDigests } from "./qa-reader-source-proof.js";
import { calculationProofPins, operandProofPins, readCalculationProofBundle, readReaderTaskReceipt } from "./qa-visible-calculation.js";

const MAX_RECEIPT_BRIDGE_QUERIES = 4;

export type RecoverableTaskCode = "VALIDATION" | "RESOURCE_EXHAUSTED";

export function isCancellationError(error: unknown): boolean {
  const record = asPublicRecord(error);
  return record?.name === "AbortError" || record?.code === "ABORT_ERR" || record?.code === "ABORTED";
}

export function recoverableTaskCode(error: unknown): RecoverableTaskCode | undefined {
  if (isCancellationError(error)) return undefined;
  const code = asPublicRecord(error)?.code;
  return code === "VALIDATION" || code === "RESOURCE_EXHAUSTED" ? code : undefined;
}

export interface ParsedTaskDeliveryReceipt {
  readonly workspaceId?: string;
  readonly recoverableOperandPins?: readonly PhysicalByteInterval[];
  readonly recoverableProofPins?: readonly PhysicalByteInterval[];
  readonly semanticStatus?: string;
  readonly scopeExhaustedWithinBudget: boolean;
  readonly openActionsTaken?: number;
  readonly rejectedProposals: readonly Record<string, unknown>[];
  readonly recoverableObservationIds: readonly string[];
  readonly droppedOrStaleObservationIds: readonly string[];
  readonly unopenedDirectoryLabels: readonly string[];
  readonly unresolvedResiduals: readonly Record<string, unknown>[];
  readonly partialBindings: readonly Record<string, unknown>[];
  readonly goalSatisfaction: readonly Record<string, unknown>[];
  readonly nextActions: readonly GapLegalAction[];
}

type ActionTarget = Exclude<GapLegalAction, { kind: "bridge_recall" }>["target"];
interface ReceiptPointerRead {
  readonly kind: "continue_incomplete" | "open_directory" | "expand_short_turn";
  readonly target: Extract<ActionTarget, { kind: "pinned_source" }> | Readonly<{ kind: "delivery_slot"; workspace_id?: string; delivery_id: string; label: string }>;
  readonly window: { readonly start_offset: number } | { readonly adjacent_turns: number };
}

type ReceiptRead = ReceiptPointerRead | Readonly<{ kind: "bridge_recall"; query: string }>;

const toStringArray = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim()) : [];

const toRecordArray = (raw: unknown): Record<string, unknown>[] =>
  Array.isArray(raw) ? raw.map(asPublicRecord).filter((r): r is Record<string, unknown> => r !== undefined) : [];

function decodeReceiptNextActions(raw: unknown): GapLegalAction[] {
  if (!Array.isArray(raw)) return [];
  const actions: GapLegalAction[] = [];
  for (const entry of raw) {
    const gapParsed = TaskObservationGapSchema.safeParse(entry);
    if (gapParsed.success) {
      actions.push(gapParsed.data.legal_action);
      continue;
    }
    const actionParsed = GapLegalActionSchema.safeParse(asPublicRecord(entry)?.legal_action ?? entry);
    if (actionParsed.success) actions.push(actionParsed.data);
  }
  return actions;
}

/** Reads public Round-1 task_delivery_receipt fields defensively via asPublicRecord and protocol GapLegalAction schemas. */
export function inspectTaskDeliveryReceipt(recallResponse: unknown): ParsedTaskDeliveryReceipt {
  const receipt = readReaderTaskReceipt(recallResponse);
  const synthesis = asPublicRecord(receipt?.evidence_synthesis);
  const relJoin = asPublicRecord(synthesis?.relational_join);
  const status = SemanticStatusSchema.safeParse(receipt?.semantic_status);
  const recoverable = new Set(toStringArray(receipt?.recoverable_observation_ids));
  const bundle = readCalculationProofBundle(receipt);
  const pins = bundle?.hasOperandPins === true ? operandProofPins(bundle) : undefined;
  const proofPins = bundle === undefined ? [] : calculationProofPins(bundle);
  const hasProofPins = proofPins.length > 0 || bundle?.hasOperandPins === true || bundle?.hasEdgePins === true;
  const openActionsTaken = asPublicRecord(receipt?.resource_vector)?.open_actions_taken;
  return {
    ...(typeof receipt?.workspace_id === "string" ? { workspaceId: receipt.workspace_id } : {}),
    ...(pins === undefined ? {} : { recoverableOperandPins: pins }),
    ...(hasProofPins ? { recoverableProofPins: proofPins } : {}),
    ...(status.success ? { semanticStatus: status.data } : {}),
    scopeExhaustedWithinBudget: receipt?.scope_status === "exhausted_under_contract" && receipt.within_wire_budget === true,
    ...(typeof openActionsTaken === "number" ? { openActionsTaken } : {}),
    rejectedProposals: toRecordArray(receipt?.rejected_observation_proposals),
    recoverableObservationIds: [...recoverable],
    droppedOrStaleObservationIds: toStringArray(receipt?.dropped_or_stale_observation_ids),
    unopenedDirectoryLabels: toStringArray(receipt?.unopened_directory_labels),
    unresolvedResiduals: toRecordArray(receipt?.unresolved_residuals),
    partialBindings: toRecordArray(relJoin?.partial_bindings),
    goalSatisfaction: toRecordArray(relJoin?.goal_satisfaction),
    nextActions: decodeReceiptNextActions(receipt?.next_actions)
  };
}

/** True when Round 1 is already certified_complete or the receipt reports zero pending gaps. */
export function isRound1ReceiptSettled(receipt: ParsedTaskDeliveryReceipt): boolean {
  if (receipt.semanticStatus === undefined || receipt.semanticStatus === "model_conflict" || receipt.rejectedProposals.length > 0) return false;
  if (receipt.semanticStatus === "certified_complete") return true;
  return receipt.unopenedDirectoryLabels.length === 0 &&
    receipt.partialBindings.length === 0 &&
    receipt.unresolvedResiduals.length === 0 &&
    receipt.droppedOrStaleObservationIds.length === 0 &&
    receipt.nextActions.length === 0;
}

/** A pin omits root_kind. A matching handle or an issued slot preserves a capsule's address. */
export function receiptPointerArgs(read: ReceiptPointerRead, responses: readonly unknown[], workspaceId?: string): Record<string, unknown> | undefined {
  const { target } = read, window = { ...read.window, byte_budget: 24_576 };
  if (target.kind === "delivery_slot") return { delivery_id: target.delivery_id, label: target.label, ...window };
  const key = versionedPinKey(target);
  for (const response of responses) {
    const rows = collectPublicRecallRows(response);
    for (const row of rows.length > 0 ? rows : collectOpenPointerRows(response)) {
      const raw = sourceTargetOf(row);
      if (raw?.root_id !== target.root_id) continue;
      const handle = parseCleanSourceTarget(raw);
      const ws = typeof raw.workspace_id === "string" ? raw.workspace_id : workspaceId ?? target.workspace_id;
      if (handle !== undefined && versionedPinKey(handle, ws) === key) return { source_target: handle, ...window };
    }
  }
  if (target.delivery_id !== undefined && RecallLabelSchema.safeParse(target.label).success) {
    return { delivery_id: target.delivery_id, label: target.label, ...window };
  }
  const handle = parseCleanSourceTarget({ ...target, root_kind: "source_record" });
  return handle === undefined ? undefined : { source_target: handle, ...window };
}

/** Dispatches Core's ordered actions only. A residual describes missing evidence and may have no routable target. */
export function collectReceiptReads(input: Readonly<{
  actions: readonly GapLegalAction[];
  priorQueries: readonly string[];
  workspaceId?: string | undefined;
  openedSlotKeys: ReadonlySet<string>;
}>): readonly ReceiptRead[] {
  const plans: ReceiptRead[] = [], seenCallKeys = new Set<string>();
  const seenQueries = new Set(input.priorQueries.map((q) => q.trim().toLowerCase()));
  let queryCount = 0;
  const pushQuery = (raw: string): void => {
    const query = raw.trim(), key = query.toLowerCase();
    if (!query || seenQueries.has(key) || queryCount >= MAX_RECEIPT_BRIDGE_QUERIES) return;
    seenQueries.add(key);
    queryCount++;
    plans.push({ kind: "bridge_recall", query });
  };
  const pushPlan = (kind: ReceiptPointerRead["kind"], target: ReceiptPointerRead["target"], window: ReceiptPointerRead["window"]): void => {
    if (input.workspaceId !== undefined && target.workspace_id !== undefined && target.workspace_id !== input.workspaceId) return;
    if (target.kind === "delivery_slot" && !RecallLabelSchema.safeParse(target.label).success) return;
    const slotKey = kind === "open_directory" && target.kind === "delivery_slot" ? `${target.delivery_id}:${target.label}` : undefined;
    if (slotKey !== undefined && input.openedSlotKeys.has(slotKey)) return;
    const address = target.kind === "delivery_slot" ? [target.delivery_id, target.label] : versionedPinKey(target);
    const key = JSON.stringify([address, window]);
    if (seenCallKeys.has(key)) return;
    seenCallKeys.add(key);
    plans.push({ kind, target, window });
  };

  for (const action of input.actions) {
    if (action.kind === "bridge_recall") {
      pushQuery(bridgeRecallQuery(action));
    } else if (action.kind === "open_directory_entry") {
      pushPlan("open_directory", action.target, { adjacent_turns: 2 });
    } else if (action.kind === "adjacent_turns") {
      pushPlan("expand_short_turn", action.target, { adjacent_turns: action.adjacent_turns });
    } else if (action.kind === "open_at") {
      pushPlan("continue_incomplete", action.target, { start_offset: action.byte_offset });
    }
  }
  return plans;
}

/** Executes issued actions in order. A successful reply can supply the next action's public handle. */
export async function executeReceiptReads(input: Readonly<{
  receipt: ParsedTaskDeliveryReceipt; workspaceId: string | undefined; priorQueries: readonly string[]; priorResponses: readonly unknown[];
  pointers: PublicQaPointerAcquisition; pointerBudget: number;
  recallBridge: (query: string) => Promise<unknown>; openPointer: (args: Record<string, unknown>) => Promise<unknown>;
}>) {
  const { receipt, workspaceId, priorQueries, priorResponses, pointers, pointerBudget, recallBridge, openPointer } = input;
  const attemptedBridgeQueries: string[] = [];
  const bridges: Array<{ query: string; response: unknown }> = [];
  const pointerReads: Array<{ read: ReceiptPointerRead; args: Record<string, unknown>; response: unknown }> = [];
  const directoryRootIds = new Set<string>();
  const failures: Array<{ read: ReceiptRead; code: RecoverableTaskCode | "NOT_FOUND" }> = [];
  const seenResponses = [...priorResponses];
  for (const read of collectReceiptReads({ actions: receipt.nextActions, workspaceId, openedSlotKeys: pointers.openedSlotKeys, priorQueries })) {
    try {
      if (read.kind === "bridge_recall") {
        attemptedBridgeQueries.push(read.query);
        const response = await recallBridge(read.query);
        bridges.push({ query: read.query, response });
        seenResponses.push(response);
      } else {
        if (pointers.stats.openPointerAttempts >= pointerBudget) continue;
        const args = receiptPointerArgs(read, seenResponses, workspaceId);
        if (args === undefined) continue;
        const response = await openTrackedPublicQaPointer(pointers, { kind: read.kind, args }, openPointer);
        if (response === undefined) continue;
        pointerReads.push({ read, args, response });
        seenResponses.push(response);
        if (read.kind === "open_directory") {
          const rootId = openedPointerRootId(response);
          if (rootId !== undefined) directoryRootIds.add(rootId);
        }
      }
    } catch (error) {
      const code = recoverableTaskCode(error);
      if (code !== undefined) failures.push({ read, code });
      else if (read.kind !== "bridge_recall" && !isCancellationError(error) && asPublicRecord(error)?.code === "NOT_FOUND") {
        failures.push({ read, code: "NOT_FOUND" });
      } else throw error;
    }
  }
  return { attemptedBridgeQueries, bridges, pointerReads, directoryRootIds, failures };
}

/** Tests observed navigation progress. A displayed passage with no physical identity still goes to the reader. */
export function hasNewReceiptSourceIntervals(
  responses: readonly unknown[], prior: readonly unknown[], workspaceId?: string, receiptPins: readonly PhysicalByteInterval[] = []
): boolean {
  const collectIntervals = (pages: readonly unknown[], known: readonly PhysicalByteInterval[]) => pages.flatMap((page) => {
    const digests = receiptExposureDigests(page);
    return collectResponseRows(page).flatMap((row) => {
      const target = sourceTargetOf(row);
      const verifiedTarget = parseCleanSourceTarget(target) === undefined ? undefined : target;
      return projectReaderSourceRow(row, verifiedTarget, known, workspaceId, digests).segments;
    });
  });
  // Candidate pins only help resolve server-issued handles. The exact returned fragment supplies the interval.
  const knownPins = [...receiptPins, ...collectIntervals(prior, []), ...collectIntervals(responses, [])];
  const coverage = mergeVersionedPhysicalIntervals(collectIntervals(prior, knownPins), workspaceId);
  return collectIntervals(responses, knownPins).some((span) => !isSpanPhysicallyCovered({
    ...span, abs_start: span.start_byte, abs_end: span.end_byte
  }, coverage, workspaceId));
}

function extractDisclosureAsOf(raw: unknown): string | undefined {
  const passage = PassageSourceDisclosureSchema.safeParse(raw);
  if (passage.success) return passage.data.evaluated_as_of;
  const tuple = SourceDisclosureSchema.safeParse(raw);
  return tuple.success ? sourceDisclosure(tuple.data).evaluated_as_of : undefined;
}

function extractEvaluatedAsOf(page: unknown, row?: Record<string, unknown>): string | undefined {
  const rec = asPublicRecord(page);
  const nonEmpty = (v: unknown) => (typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined);
  const direct = nonEmpty(rec?.as_of) ?? nonEmpty(asPublicRecord(rec?.index)?.as_of) ??
    extractDisclosureAsOf(row?.source_disclosure) ?? extractDisclosureAsOf(asPublicRecord(rec?.shared_qualifiers)?.source_disclosure);
  if (direct !== undefined) return direct;
  for (const r of collectResponseRows(page)) {
    const asOf = extractDisclosureAsOf(r.source_disclosure);
    if (asOf !== undefined) return asOf;
  }
  return undefined;
}

function hasVerifiedAdjacentCoverage(input: Readonly<{
  pinKey: string; requiredRadius: number; bridgeAsOf: string | undefined; continuity: Record<string, unknown> | undefined;
  pointerResponses: readonly unknown[]; adjacentPointerActions: ReadonlyMap<unknown, Record<string, unknown>>;
  deliveryAsOfById: ReadonlyMap<string, string>; knownPins: readonly PhysicalByteInterval[]; workspaceId?: string | undefined;
  project: (row: Record<string, unknown>, known: readonly PhysicalByteInterval[], digests?: ReadonlySet<string>) => ReturnType<typeof projectReaderSourceRow>;
}>): boolean {
  const { pinKey, requiredRadius, bridgeAsOf, continuity, pointerResponses, adjacentPointerActions, deliveryAsOfById, knownPins, workspaceId, project } = input;
  if (bridgeAsOf === undefined) return false;
  for (const resp of pointerResponses) {
    const req = adjacentPointerActions.get(resp);
    if (typeof req?.adjacent_turns !== "number" || req.adjacent_turns < requiredRadius ||
      (req.start_offset !== undefined && req.start_offset !== 0) || typeof req.byte_budget !== "number") continue;
    const ptrRows = collectOpenPointerRows(resp), primary = ptrRows[0];
    if (primary === undefined) continue;
    const respAsOf = typeof req.delivery_id === "string"
      ? (extractEvaluatedAsOf(resp, primary) ?? deliveryAsOfById.get(req.delivery_id))
      : extractEvaluatedAsOf(resp, primary);
    if (respAsOf !== bridgeAsOf) continue;
    const primaryProj = project(primary, knownPins), pSpan = asPublicRecord(sourceTargetOf(primary)?.span);
    if (primaryProj.pin === undefined || !primaryProj.allFragmentsPinned ||
      versionedPinKey(primaryProj.pin, workspaceId) !== pinKey || pSpan?.content_start !== 0 || pSpan.content_complete !== true) continue;
    let totalBytes = primaryProj.segments.reduce((s, seg) => s + (seg.end_byte - seg.start_byte), 0), adjComplete = true;
    const adjRows = ptrRows.slice(1);
    for (const adjRow of adjRows) {
      const adjProj = project(adjRow, knownPins), aSpan = asPublicRecord(sourceTargetOf(adjRow)?.span);
      if (adjProj.pin === undefined || !adjProj.allFragmentsPinned || aSpan?.content_start !== 0 || aSpan.content_complete !== true) { adjComplete = false; break; }
      totalBytes += adjProj.segments.reduce((s, seg) => s + (seg.end_byte - seg.start_byte), 0);
    }
    // `readAdjacentSourceRoots` splits remaining budget across `potentialSlots <= requiredRadius * 2` (`>= 4` UTF-8 bytes/slot).
    if (!adjComplete || req.byte_budget - totalBytes < 4 * requiredRadius * 2) continue;
    if (continuity?.has_prev_turn === true && !adjRows.some((r) => r.relation === "prev_round_in_session" && r.step === 1)) continue;
    if (continuity?.has_next_turn === true && !adjRows.some((r) => r.relation === "next_round_in_session" && r.step === 1)) continue;
    return true;
  }
  return false;
}

/** Skips bridge continuation or short-turn opens only when prior reads verifiably cover the requested window and adjacency. */
export function buildBridgeRowSkipper(input: Readonly<{
  priorPages: readonly unknown[]; currentPage: unknown; pointerResponses: readonly unknown[];
  adjacentPointerActions: ReadonlyMap<unknown, Record<string, unknown>>;
  workspaceId?: string | undefined; receiptPins?: readonly PhysicalByteInterval[];
}>): SkipPublicQaCandidate {
  const { priorPages, currentPage, pointerResponses, adjacentPointerActions, workspaceId, receiptPins = [] } = input;
  const project = (row: Record<string, unknown>, known: readonly PhysicalByteInterval[], digests?: ReadonlySet<string>) => {
    const t = sourceTargetOf(row);
    return projectReaderSourceRow(row, parseCleanSourceTarget(t) === undefined ? undefined : t, known, workspaceId, digests);
  };
  const collectSegs = (pages: readonly unknown[], known: readonly PhysicalByteInterval[]) =>
    pages.flatMap((p) => { const d = receiptExposureDigests(p); return collectResponseRows(p).flatMap((r) => project(r, known, d).segments); });
  const knownPins = [...receiptPins, ...collectSegs(priorPages, []), ...collectSegs([currentPage], [])];
  const priorCoverage = mergeVersionedPhysicalIntervals(collectSegs(priorPages, knownPins), workspaceId);
  const verifiedEnds = new Map<string, number>(), deliveryAsOfById = new Map<string, string>();
  for (const page of priorPages) {
    const deliveryId = asPublicRecord(page)?.delivery_id, pageAsOf = extractEvaluatedAsOf(page);
    if (typeof deliveryId === "string" && deliveryId.length > 0 && pageAsOf !== undefined) deliveryAsOfById.set(deliveryId, pageAsOf);
    const digests = receiptExposureDigests(page);
    for (const r of collectResponseRows(page)) {
      const proj = project(r, knownPins, digests), span = asPublicRecord(sourceTargetOf(r)?.span);
      if (proj.pin === undefined || !proj.allFragmentsPinned || span?.content_complete !== true || typeof span.content_end !== "number") continue;
      if (proj.segments.some((s) => s.end_byte === span.content_end)) verifiedEnds.set(versionedPinKey(proj.pin, workspaceId), span.content_end);
    }
  }
  const currentDigests = receiptExposureDigests(currentPage);
  return (candidate) => {
    if (currentDigests !== undefined && currentDigests.size === 0) return true;
    const projected = project(candidate.row, knownPins, currentDigests);
    if (projected.pin === undefined) return false;
    const pinKey = versionedPinKey(projected.pin, workspaceId), bridgeAsOf = extractEvaluatedAsOf(currentPage, candidate.row);
    const checkAdj = (requiredRadius: number) => hasVerifiedAdjacentCoverage({
      pinKey, requiredRadius, bridgeAsOf, continuity: asPublicRecord(candidate.row.continuity),
      pointerResponses, adjacentPointerActions, deliveryAsOfById, knownPins, workspaceId, project
    });
    if (candidate.kind === "continue_incomplete") {
      const startOffset = candidate.startOffset ?? 0, verifiedEnd = verifiedEnds.get(pinKey);
      const targetEnd = verifiedEnd === undefined ? startOffset + CONTINUATION_BYTE_BUDGET : Math.min(startOffset + CONTINUATION_BYTE_BUDGET, verifiedEnd);
      const bytesCovered = targetEnd <= startOffset || isSpanPhysicallyCovered({ ...projected.pin, abs_start: startOffset, abs_end: targetEnd }, priorCoverage, workspaceId);
      return bytesCovered && (candidate.adjacentTurns === undefined || checkAdj(candidate.adjacentTurns));
    }
    return checkAdj(2);
  };
}

/** Formats a concise `[Receipt gaps]` section for Call-2b over newly collected Round-2 spans. */
export function formatReceiptGapsBlock(receipt: ParsedTaskDeliveryReceipt, premiseGoals: readonly PremiseGoal[] | undefined): string {
  const lines: string[] = [];
  if (receipt.rejectedProposals.length > 0) lines.push(`rejected_observation_proposals=${JSON.stringify(receipt.rejectedProposals.slice(0, 8))}`);
  if (receipt.droppedOrStaleObservationIds.length > 0) {
    lines.push(`dropped_or_stale=${receipt.droppedOrStaleObservationIds.join(",")}`);
  }
  if (receipt.partialBindings.length > 0) {
    lines.push(`partial_bindings=${JSON.stringify(receipt.partialBindings.slice(0, 6))}`);
  }
  if (receipt.unresolvedResiduals.length > 0) {
    lines.push(`unresolved_residuals=${JSON.stringify(receipt.unresolvedResiduals.slice(0, 6))}`);
  }
  if (receipt.nextActions.length > 0) {
    const actionSummaries = receipt.nextActions.slice(0, 4).map((action) => {
      if (action.kind === "bridge_recall") return { kind: action.kind, query_hint: action.query_hint };
      if (action.kind === "open_directory_entry") return { kind: action.kind, label: action.label };
      if (action.kind === "adjacent_turns") return { kind: action.kind, root_id: action.root_id, adjacent_turns: action.adjacent_turns };
      return { kind: action.kind, root_id: action.root_id, byte_offset: action.byte_offset };
    });
    lines.push(`next_actions=${JSON.stringify(actionSummaries)}`);
  }
  if (premiseGoals !== undefined && premiseGoals.length > 0) {
    const satById = new Map(receipt.goalSatisfaction.map((g) => [String(g.goal_id ?? ""), String(g.status ?? "")]));
    const missingGoals = premiseGoals
      .filter((g) => satById.get(g.goal_id) !== "witnessed")
      .map((g) => `${g.goal_id}(${satById.get(g.goal_id) || "unwitnessed"})`);
    if (missingGoals.length > 0) lines.push(`missing_premise_goals=${missingGoals.join(",")}`);
  }
  return lines.length === 0 ? "" : `[Receipt gaps]\n${lines.join("\n")}`;
}
