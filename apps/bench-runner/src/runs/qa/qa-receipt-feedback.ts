import { computeExposureSlicePin, parsePinnedPublicSpanPin, versionedPinKey } from "@do-soul/alaya-core";
import {
  GapLegalActionSchema, RecallLabelSchema, SemanticStatusSchema, SourceDisclosureSchema, SourceOpenTargetSchema, TaskObservationGapSchema,
  bridgeRecallQuery, canonicalJson, sourceDisclosure, type GapLegalAction, type PhysicalByteInterval, type PremiseGoal, type SourceOpenTarget
} from "@do-soul/alaya-protocol";
import { asPublicRecord, collectDirectoryRows, collectOpenPointerRows, collectPublicRecallRows, extractRowFragments, sourceTargetOf } from "./qa-public-recall.js";
import { coalesceIntervals } from "./qa-session-passage-pack.js";
import { calculationProofPins, operandProofPins, readCalculationProofBundle, readReaderTaskReceipt } from "./qa-visible-calculation.js";
const MAX_RECEIPT_BRIDGE_QUERIES = 4;
export const CONTINUATION_BYTE_BUDGET = 24_576;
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
export interface PublicQaAcquisitionStats {
  readonly openPointerAttempts: number; readonly openPointerCalls: number; readonly openPointerFailures: number;
  readonly incompleteContinuations: number; readonly directoryOpens: number; readonly shortTurnExpansions: number;
}
export type OpenedSlotCoverage = Readonly<{ completeFromZero: boolean; intervals: readonly { start: number; end: number }[] }>;
export type OpenedPinTarget = Readonly<{ clean: SourceOpenTarget; ws: string | undefined }>;
export interface PublicQaPointerAcquisition {
  readonly pointerResponses: unknown[]; readonly shortTurnResponseIndices: number[];
  readonly openedSlotKeys: Set<string>; readonly openedSlotRootIds: Map<string, string>;
  readonly openedSlotPins: Map<string, string>;
  readonly openedPinTargets: Map<string, OpenedPinTarget>;
  readonly openedStatementSetPins: Map<string, string>;
  readonly openedSlotCoverage: Map<string, OpenedSlotCoverage>;
  readonly completedPointerCallKeys: Set<string>; readonly completedBridgeQueries: Set<string>;
  readonly stats: { -readonly [Key in keyof PublicQaAcquisitionStats]: PublicQaAcquisitionStats[Key] };
}
export interface PlannedOpenPointerCall {
  readonly kind: "continue_incomplete" | "open_directory" | "expand_short_turn";
  readonly args: Record<string, unknown>;
}
export function parseCleanSourceTarget(rawTarget: unknown): SourceOpenTarget | undefined {
  const rec = asPublicRecord(rawTarget);
  if (rec === undefined) return undefined;
  const parsed = SourceOpenTargetSchema.safeParse({
    root_kind: rec.root_kind, root_id: rec.root_id, source_version: rec.source_version, content_digest: rec.content_digest,
    ...(rec.evidence_object_id == null ? {} : { evidence_object_id: rec.evidence_object_id })
  });
  return parsed.success ? parsed.data : undefined;
}
export function openedPointerRootId(response: unknown): string | undefined {
  const rootId = asPublicRecord(asPublicRecord(response)?.target)?.root_id ?? asPublicRecord(collectOpenPointerRows(response)[0]?.target)?.root_id;
  return typeof rootId === "string" && rootId.length > 0 ? rootId : undefined;
}
export function createPublicQaPointerAcquisition(): PublicQaPointerAcquisition {
  return {
    pointerResponses: [], shortTurnResponseIndices: [], openedSlotKeys: new Set(),
    openedSlotRootIds: new Map(), openedSlotPins: new Map(),
    openedPinTargets: new Map(), openedStatementSetPins: new Map(), openedSlotCoverage: new Map(),
    completedPointerCallKeys: new Set(), completedBridgeQueries: new Set(),
    stats: { openPointerAttempts: 0, openPointerCalls: 0, openPointerFailures: 0, incompleteContinuations: 0, directoryOpens: 0, shortTurnExpansions: 0 }
  };
}
export function canonicalBridgeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/gu, " ");
}
function statementSetKey(raw: unknown): string | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const ids = raw.filter((s): s is string => typeof s === "string" && s.length > 0);
  return ids.length === raw.length ? canonicalJson([...new Set(ids)].sort()) : undefined;
}
function decodeDisclosureClock(raw: unknown): string | undefined {
  const parsed = SourceDisclosureSchema.safeParse(raw);
  if (parsed.success) {
    const asOf = sourceDisclosure(parsed.data).evaluated_as_of;
    return asOf.length > 0 ? asOf : undefined;
  }
  const rec = asPublicRecord(raw);
  return typeof rec?.evaluated_as_of === "string" && rec.evaluated_as_of.length > 0 ? rec.evaluated_as_of : undefined;
}
function responseClock(response: unknown): string | undefined {
  const rec = asPublicRecord(response);
  if (rec === undefined) return undefined;
  const direct = typeof rec.as_of === "string" && rec.as_of.length > 0 ? rec.as_of : undefined;
  if (direct !== undefined) return direct;
  const contClock = asPublicRecord(rec.continuation)?.interpretation_clock;
  if (typeof contClock === "string" && contClock.length > 0) return contClock;
  return decodeDisclosureClock(rec.source_disclosure)
    ?? decodeDisclosureClock(asPublicRecord(rec.content)?.source_disclosure)
    ?? decodeDisclosureClock(asPublicRecord(rec.shared_qualifiers)?.source_disclosure)
    ?? decodeDisclosureClock(collectOpenPointerRows(response)[0]?.source_disclosure);
}
function clockKeyForWindow(window: ReceiptPointerRead["window"], clock: string | undefined): string | null {
  return "adjacent_turns" in window ? (clock ?? "direct:live") : null;
}
function deliveryResponseClock(deliveryId: string, responses: readonly unknown[]): string | undefined {
  for (const response of responses) {
    if (asPublicRecord(response)?.delivery_id !== deliveryId) continue;
    const clk = responseClock(response);
    if (clk !== undefined) return clk;
  }
  return undefined;
}
function effectiveReadClock(
  args: Record<string, unknown>, responses: readonly unknown[], directAsOf?: string
): string | undefined {
  const deliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  if (deliveryId !== undefined) return deliveryResponseClock(deliveryId, responses) ?? directAsOf ?? `delivery:${deliveryId}`;
  return directAsOf;
}
function canonicalAdjacencyClock(
  args: Record<string, unknown>, response: unknown, responses: readonly unknown[]
): string | undefined {
  const fromResp = responseClock(response);
  if (fromResp !== undefined) return fromResp;
  const deliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  return deliveryId === undefined ? undefined : deliveryResponseClock(deliveryId, responses);
}
function actionBatchDedupKey(
  target: ReceiptPointerRead["target"], window: ReceiptPointerRead["window"], workspaceId?: string
): string {
  const address = target.kind === "delivery_slot"
    ? ["slot", target.delivery_id, target.label]
    : ["pin", versionedPinKey(target, workspaceId ?? target.workspace_id), target.delivery_id ?? null, target.label ?? null];
  return JSON.stringify([address, window]);
}
function routedPointerCallKey(
  args: Record<string, unknown>, window: ReceiptPointerRead["window"], workspaceId?: string, clock?: string
): string | undefined {
  const deliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  const label = typeof args.label === "string" && args.label.length > 0 ? args.label : undefined;
  if (deliveryId !== undefined && label !== undefined) {
    return JSON.stringify([["addr", "slot", deliveryId, label], window, clockKeyForWindow(window, clock)]);
  }
  const clean = parseCleanSourceTarget(args.source_target);
  if (clean !== undefined) {
    return JSON.stringify([["addr", "pin", versionedPinKey(clean, workspaceId ?? "")], window, clockKeyForWindow(window, clock)]);
  }
  return undefined;
}
function pointerWindowFromArgs(args: Record<string, unknown>): ReceiptPointerRead["window"] | undefined {
  if (typeof args.start_offset === "number" && Number.isSafeInteger(args.start_offset) && args.start_offset >= 0) {
    return { start_offset: args.start_offset };
  }
  if (typeof args.adjacent_turns === "number" && Number.isSafeInteger(args.adjacent_turns) && args.adjacent_turns >= 0) {
    return { adjacent_turns: args.adjacent_turns };
  }
  return undefined;
}
function resolvedPointerTargetFromResponse(response: unknown, workspaceId?: string): OpenedPinTarget | undefined {
  const raw = asPublicRecord(asPublicRecord(response)?.target) ?? asPublicRecord(collectOpenPointerRows(response)[0]?.target);
  const clean = parseCleanSourceTarget(raw);
  if (clean === undefined) return undefined;
  const ws = typeof raw?.workspace_id === "string" && raw.workspace_id.length > 0 ? raw.workspace_id : workspaceId;
  return { clean, ws };
}
function matchRowByIssuedSlicePin(
  row: Record<string, unknown>, openedPinTargets: ReadonlyMap<string, OpenedPinTarget>, workspaceId?: string
): OpenedPinTarget | undefined {
  if (openedPinTargets.size === 0) return undefined;
  for (const frag of extractRowFragments(row)) {
    const rawSpans = frag.exactSlice?.issuedSpans;
    if (!Array.isArray(rawSpans) || frag.endByte <= frag.startByte) continue;
    let slicePin: string | undefined;
    for (const raw of rawSpans) {
      const id = asPublicRecord(raw)?.span_id;
      const parsed = typeof id === "string" ? parsePinnedPublicSpanPin(id) : undefined;
      if (parsed !== undefined) { slicePin = parsed; break; }
    }
    if (slicePin === undefined) continue;
    let matched: OpenedPinTarget | undefined;
    for (const candidate of openedPinTargets.values()) {
      const ws = candidate.ws ?? workspaceId;
      if (ws === undefined || ws.length === 0) continue;
      if (computeExposureSlicePin({ ...candidate.clean, workspace_id: ws, start_byte: frag.startByte, end_byte: frag.endByte }) !== slicePin) continue;
      if (matched !== undefined && versionedPinKey(matched.clean, matched.ws ?? "") !== versionedPinKey(candidate.clean, candidate.ws ?? "")) {
        return undefined;
      }
      matched = candidate;
    }
    if (matched !== undefined) return matched;
  }
  return undefined;
}
function resolvedTargetForRead(
  read: ReceiptPointerRead, args: Record<string, unknown>, responses: readonly unknown[],
  pointers: Pick<PublicQaPointerAcquisition, "openedPinTargets" | "openedStatementSetPins">, workspaceId?: string
): OpenedPinTarget | undefined {
  if (read.target.kind === "pinned_source") {
    const clean = parseCleanSourceTarget(read.target);
    return clean === undefined ? undefined : { clean, ws: workspaceId ?? read.target.workspace_id };
  }
  const argTarget = parseCleanSourceTarget(args.source_target);
  if (argTarget !== undefined) return { clean: argTarget, ws: workspaceId };
  for (const response of responses) {
    const rec = asPublicRecord(response);
    if (rec?.delivery_id !== read.target.delivery_id) continue;
    for (const row of [...collectPublicRecallRows(response), ...collectDirectoryRows(response)]) {
      if (row.label !== read.target.label) continue;
      const raw = sourceTargetOf(row);
      const clean = parseCleanSourceTarget(raw);
      if (clean !== undefined) {
        const ws = typeof raw?.workspace_id === "string" && raw.workspace_id.length > 0 ? raw.workspace_id : workspaceId;
        return { clean, ws };
      }
      const stmtKey = statementSetKey(row.statement_ids);
      if (stmtKey !== undefined) {
        const pinKey = pointers.openedStatementSetPins.get(stmtKey);
        const found = pinKey === undefined ? undefined : pointers.openedPinTargets.get(pinKey);
        if (found !== undefined) return found;
      }
      const bySlice = matchRowByIssuedSlicePin(row, pointers.openedPinTargets, workspaceId);
      if (bySlice !== undefined) return bySlice;
    }
  }
  return undefined;
}
function resolvedPointerCallKey(pinKey: string, window: ReceiptPointerRead["window"], clock?: string): string {
  return JSON.stringify([["canonical_pin", pinKey], window, clockKeyForWindow(window, clock)]);
}
export function isCompletedPointerRead(
  pointers: PublicQaPointerAcquisition, read: ReceiptPointerRead, args: Record<string, unknown>,
  responses: readonly unknown[], workspaceId?: string, directAsOf?: string
): boolean {
  const clock = effectiveReadClock(args, responses, directAsOf);
  const routedKey = routedPointerCallKey(args, read.window, workspaceId, clock);
  if (routedKey !== undefined && pointers.completedPointerCallKeys.has(routedKey)) return true;
  const argDeliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  const argLabel = typeof args.label === "string" && args.label.length > 0 ? args.label : undefined;
  if (argDeliveryId !== undefined && argLabel !== undefined) {
    const cachedPin = pointers.openedSlotPins.get(`${argDeliveryId}:${argLabel}`);
    if (cachedPin !== undefined && pointers.completedPointerCallKeys.has(resolvedPointerCallKey(cachedPin, read.window, clock))) return true;
  }
  const resolved = resolvedTargetForRead(read, args, responses, pointers, workspaceId);
  if (resolved === undefined) return false;
  const scopedKey = resolvedPointerCallKey(versionedPinKey(resolved.clean, resolved.ws ?? ""), read.window, clock);
  if (pointers.completedPointerCallKeys.has(scopedKey)) return true;
  if (resolved.ws !== undefined && resolved.ws.length > 0) {
    return pointers.completedPointerCallKeys.has(resolvedPointerCallKey(versionedPinKey(resolved.clean, ""), read.window, clock));
  }
  return false;
}
function recordStatementSetAlias(
  state: PublicQaPointerAcquisition, deliveryId: string, label: string, pinKey: string, responses: readonly unknown[]
): void {
  for (const response of responses) {
    if (asPublicRecord(response)?.delivery_id !== deliveryId) continue;
    for (const row of collectDirectoryRows(response)) {
      if (row.label !== label) continue;
      const stmtKey = statementSetKey(row.statement_ids);
      if (stmtKey !== undefined) state.openedStatementSetPins.set(stmtKey, pinKey);
    }
  }
}
function recordCompletedPointerFromArgs(
  state: PublicQaPointerAcquisition, args: Record<string, unknown>, response: unknown,
  workspaceId?: string, responses: readonly unknown[] = [], directAsOf?: string
): void {
  const window = pointerWindowFromArgs(args);
  if (window === undefined) return;
  const preClock = effectiveReadClock(args, responses, directAsOf);
  const postClock = responseClock(response) ?? preClock;
  const preRoutedKey = routedPointerCallKey(args, window, workspaceId, preClock);
  if (preRoutedKey !== undefined) state.completedPointerCallKeys.add(preRoutedKey);
  if (postClock !== preClock) {
    const postRoutedKey = routedPointerCallKey(args, window, workspaceId, postClock);
    if (postRoutedKey !== undefined) state.completedPointerCallKeys.add(postRoutedKey);
  }
  const deliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  const label = typeof args.label === "string" && args.label.length > 0 ? args.label : undefined;
  const argTarget = parseCleanSourceTarget(args.source_target);
  const resolved = resolvedPointerTargetFromResponse(response, workspaceId) ??
    (argTarget === undefined ? undefined : { clean: argTarget, ws: workspaceId });
  if (resolved === undefined) return;
  const pinKey = versionedPinKey(resolved.clean, resolved.ws ?? "");
  state.openedPinTargets.set(pinKey, resolved);
  const canonicalClock = "adjacent_turns" in window ? canonicalAdjacencyClock(args, response, responses) : undefined;
  if (!("adjacent_turns" in window) || canonicalClock !== undefined) {
    state.completedPointerCallKeys.add(resolvedPointerCallKey(pinKey, window, canonicalClock));
  }
  if (deliveryId !== undefined && label !== undefined) {
    state.openedSlotPins.set(`${deliveryId}:${label}`, pinKey);
    recordStatementSetAlias(state, deliveryId, label, pinKey, responses);
  }
}
function recordOpenedPointerSlot(
  args: Record<string, unknown>, response: unknown, openedSlotKeys: Set<string>,
  openedSlotRootIds: Map<string, string>, openedSlotCoverage: Map<string, OpenedSlotCoverage>
): void {
  const deliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
  const label = typeof args.label === "string" ? args.label : undefined;
  if (deliveryId === undefined || label === undefined || label.length === 0) return;
  const slotKey = `${deliveryId}:${label}`;
  const primaryRow = collectOpenPointerRows(response)[0];
  const rootId = openedPointerRootId(response);
  if (rootId === undefined) return;
  openedSlotRootIds.set(slotKey, rootId);
  if (primaryRow?.payload_available !== true) return;
  const span = asPublicRecord(asPublicRecord(primaryRow.target)?.span) ?? asPublicRecord(asPublicRecord(asPublicRecord(response)?.content)?.span);
  const start = typeof span?.content_start === "number" && Number.isSafeInteger(span.content_start) && span.content_start >= 0 ? span.content_start : undefined;
  const end = typeof span?.content_end === "number" && Number.isSafeInteger(span.content_end) && start !== undefined && span.content_end >= start ? span.content_end : undefined;
  const existing = openedSlotCoverage.get(slotKey);
  const completeFromZero = (existing?.completeFromZero ?? false) || (span?.content_complete === true && start === 0);
  const nextInterval = start !== undefined && end !== undefined && end > start ? [{ start, end }] : [];
  openedSlotCoverage.set(slotKey, { completeFromZero, intervals: coalesceIntervals([...(existing?.intervals ?? []), ...nextInterval]) });
  if (completeFromZero) openedSlotKeys.add(slotKey);
}
export async function openTrackedPublicQaPointer(
  state: PublicQaPointerAcquisition, { kind, args }: PlannedOpenPointerCall,
  runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>, workspaceId?: string,
  responses?: readonly unknown[], directAsOf?: string
): Promise<unknown> {
  state.stats.openPointerAttempts += 1;
  try {
    const response = await runOpenPointer(args);
    recordOpenedPointerSlot(args, response, state.openedSlotKeys, state.openedSlotRootIds, state.openedSlotCoverage);
    recordCompletedPointerFromArgs(state, args, response, workspaceId, responses, directAsOf);
    state.stats.openPointerCalls += 1;
    if (kind === "continue_incomplete") state.stats.incompleteContinuations += 1;
    else if (kind === "open_directory") state.stats.directoryOpens += 1;
    else state.stats.shortTurnExpansions += 1;
    return response;
  } catch (error) {
    state.stats.openPointerFailures += 1;
    throw error;
  }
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
    if (gapParsed.success) { actions.push(gapParsed.data.legal_action); continue; }
    const actionParsed = GapLegalActionSchema.safeParse(asPublicRecord(entry)?.legal_action ?? entry);
    if (actionParsed.success) actions.push(actionParsed.data);
  }
  return actions;
}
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
export function isRound1ReceiptSettled(receipt: ParsedTaskDeliveryReceipt): boolean {
  if (receipt.semanticStatus === undefined || receipt.semanticStatus === "model_conflict" || receipt.rejectedProposals.length > 0) return false;
  if (receipt.semanticStatus === "certified_complete") return true;
  return receipt.unopenedDirectoryLabels.length === 0 && receipt.partialBindings.length === 0 &&
    receipt.unresolvedResiduals.length === 0 && receipt.droppedOrStaleObservationIds.length === 0 && receipt.nextActions.length === 0;
}
export function receiptPointerArgs(read: ReceiptPointerRead, responses: readonly unknown[], workspaceId?: string): Record<string, unknown> | undefined {
  const { target } = read, window = { ...read.window, byte_budget: CONTINUATION_BYTE_BUDGET };
  if (target.kind === "delivery_slot") return { delivery_id: target.delivery_id, label: target.label, ...window };
  // Preserve historical delivery clock on delivery-anchored adjacency reads even when an open_pointer handle exists in responses.
  if ("adjacent_turns" in read.window && target.delivery_id !== undefined && RecallLabelSchema.safeParse(target.label).success) {
    return { delivery_id: target.delivery_id, label: target.label, ...window };
  }
  const key = versionedPinKey(target);
  for (const response of responses) {
    const recallRows = [...collectPublicRecallRows(response), ...collectDirectoryRows(response)];
    for (const row of recallRows.length > 0 ? recallRows : collectOpenPointerRows(response)) {
      const raw = sourceTargetOf(row);
      if (raw?.root_id !== target.root_id) continue;
      const handle = parseCleanSourceTarget(raw);
      const ws = typeof raw.workspace_id === "string" && raw.workspace_id.length > 0 ? raw.workspace_id : workspaceId ?? target.workspace_id;
      if (handle !== undefined && versionedPinKey(handle, ws) === key) return { source_target: handle, ...window };
    }
  }
  if (target.delivery_id !== undefined && RecallLabelSchema.safeParse(target.label).success) {
    return { delivery_id: target.delivery_id, label: target.label, ...window };
  }
  const handle = parseCleanSourceTarget({ ...target, root_kind: "source_record" });
  return handle === undefined ? undefined : { source_target: handle, ...window };
}
export function collectReceiptReads(input: Readonly<{
  actions: readonly GapLegalAction[]; priorQueries: readonly string[]; workspaceId?: string | undefined;
  openedSlotKeys: ReadonlySet<string>; maxBridgeQueries?: number; directAsOf?: string | undefined;
  completedPointerCallKeys?: ReadonlySet<string>; completedBridgeQueries?: ReadonlySet<string>;
}>): readonly ReceiptRead[] {
  const plans: ReceiptRead[] = [], seenCallKeys = new Set<string>();
  const seenQueries = new Set([
    ...input.priorQueries.map(canonicalBridgeQuery),
    ...(input.completedBridgeQueries ?? [])
  ].filter((q) => q.length > 0));
  const queryCap = input.maxBridgeQueries ?? MAX_RECEIPT_BRIDGE_QUERIES;
  let queryCount = 0;
  const pushQuery = (raw: string): void => {
    const query = raw.trim(), key = canonicalBridgeQuery(query);
    if (!query || seenQueries.has(key) || queryCount >= queryCap) return;
    seenQueries.add(key); queryCount += 1; plans.push({ kind: "bridge_recall", query });
  };
  const pushPlan = (kind: ReceiptPointerRead["kind"], target: ReceiptPointerRead["target"], window: ReceiptPointerRead["window"]): void => {
    if (input.workspaceId !== undefined && target.workspace_id !== undefined && target.workspace_id !== input.workspaceId) return;
    if (target.kind === "delivery_slot" && !RecallLabelSchema.safeParse(target.label).success) return;
    const key = actionBatchDedupKey(target, window, input.workspaceId);
    if (seenCallKeys.has(key)) return;
    seenCallKeys.add(key);
    plans.push({ kind, target, window });
  };
  for (const action of input.actions) {
    if (action.kind === "bridge_recall") pushQuery(bridgeRecallQuery(action));
    else if (action.kind === "open_directory_entry") pushPlan("open_directory", action.target, { adjacent_turns: 2 });
    else if (action.kind === "adjacent_turns") pushPlan("expand_short_turn", action.target, { adjacent_turns: action.adjacent_turns });
    else if (action.kind === "open_at") pushPlan("continue_incomplete", action.target, { start_offset: action.byte_offset });
  }
  return plans;
}
export async function executeReceiptReads(input: Readonly<{
  receipt: ParsedTaskDeliveryReceipt; workspaceId: string | undefined; priorQueries: readonly string[]; priorResponses: readonly unknown[];
  pointers: PublicQaPointerAcquisition; pointerBudget: number; maxBridgeQueries?: number; directAsOf?: string | undefined;
  recallBridge: (query: string) => Promise<unknown>; openPointer: (args: Record<string, unknown>) => Promise<unknown>;
}>) {
  const { receipt, workspaceId, priorQueries, priorResponses, pointers, pointerBudget, directAsOf, recallBridge, openPointer } = input;
  const attemptedBridgeQueries: string[] = [];
  const bridges: Array<{ query: string; response: unknown }> = [];
  const pointerReads: Array<{ read: ReceiptPointerRead; args: Record<string, unknown>; response: unknown }> = [];
  const directoryRootIds = new Set<string>();
  const failures: Array<{ read: ReceiptRead; code: RecoverableTaskCode | "NOT_FOUND" }> = [];
  const seenResponses = [...priorResponses];
  for (const read of collectReceiptReads({
    actions: receipt.nextActions, workspaceId, openedSlotKeys: pointers.openedSlotKeys, priorQueries, directAsOf,
    completedPointerCallKeys: pointers.completedPointerCallKeys, completedBridgeQueries: pointers.completedBridgeQueries,
    ...(input.maxBridgeQueries === undefined ? {} : { maxBridgeQueries: input.maxBridgeQueries })
  })) {
    try {
      if (read.kind === "bridge_recall") {
        attemptedBridgeQueries.push(read.query);
        const response = await recallBridge(read.query);
        bridges.push({ query: read.query, response });
        seenResponses.push(response);
        pointers.completedBridgeQueries.add(canonicalBridgeQuery(read.query));
      } else {
        if (pointers.stats.openPointerAttempts >= pointerBudget) continue;
        const args = receiptPointerArgs(read, seenResponses, workspaceId);
        if (args === undefined) continue;
        if (isCompletedPointerRead(pointers, read, args, seenResponses, workspaceId, directAsOf)) continue;
        const preTarget = resolvedTargetForRead(read, args, seenResponses, pointers, workspaceId);
        const preClock = effectiveReadClock(args, seenResponses, directAsOf);
        const response = await openTrackedPublicQaPointer(pointers, { kind: read.kind, args }, openPointer, workspaceId, seenResponses, directAsOf);
        if (response === undefined) continue;
        pointerReads.push({ read, args, response });
        seenResponses.push(response);
        const postClock = responseClock(response) ?? preClock;
        const postTarget = resolvedPointerTargetFromResponse(response, workspaceId) ?? preTarget;
        const preRoutedKey = routedPointerCallKey(args, read.window, workspaceId, preClock);
        if (preRoutedKey !== undefined) pointers.completedPointerCallKeys.add(preRoutedKey);
        if (postClock !== preClock) {
          const postRoutedKey = routedPointerCallKey(args, read.window, workspaceId, postClock);
          if (postRoutedKey !== undefined) pointers.completedPointerCallKeys.add(postRoutedKey);
        }
        if (postTarget !== undefined) {
          const postPin = versionedPinKey(postTarget.clean, postTarget.ws ?? "");
          pointers.openedPinTargets.set(postPin, postTarget);
          const canonicalClock = "adjacent_turns" in read.window ? canonicalAdjacencyClock(args, response, seenResponses) : undefined;
          if (!("adjacent_turns" in read.window) || canonicalClock !== undefined) {
            pointers.completedPointerCallKeys.add(resolvedPointerCallKey(postPin, read.window, canonicalClock));
          }
          const argDeliveryId = typeof args.delivery_id === "string" && args.delivery_id.length > 0 ? args.delivery_id : undefined;
          const argLabel = typeof args.label === "string" && args.label.length > 0 ? args.label : undefined;
          if (argDeliveryId !== undefined && argLabel !== undefined) {
            pointers.openedSlotPins.set(`${argDeliveryId}:${argLabel}`, postPin);
            recordStatementSetAlias(pointers, argDeliveryId, argLabel, postPin, seenResponses);
          }
        }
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
export function formatReceiptGapsBlock(receipt: ParsedTaskDeliveryReceipt, premiseGoals: readonly PremiseGoal[] | undefined): string {
  const lines: string[] = [];
  if (receipt.rejectedProposals.length > 0) lines.push(`rejected_observation_proposals=${JSON.stringify(receipt.rejectedProposals.slice(0, 8))}`);
  if (receipt.droppedOrStaleObservationIds.length > 0) lines.push(`dropped_or_stale=${receipt.droppedOrStaleObservationIds.join(",")}`);
  if (receipt.partialBindings.length > 0) lines.push(`partial_bindings=${JSON.stringify(receipt.partialBindings.slice(0, 6))}`);
  if (receipt.unresolvedResiduals.length > 0) lines.push(`unresolved_residuals=${JSON.stringify(receipt.unresolvedResiduals.slice(0, 6))}`);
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
    const missingGoals = premiseGoals.filter((g) => satById.get(g.goal_id) !== "witnessed").map((g) => `${g.goal_id}(${satById.get(g.goal_id) || "unwitnessed"})`);
    if (missingGoals.length > 0) lines.push(`missing_premise_goals=${missingGoals.join(",")}`);
  }
  return lines.length === 0 ? "" : `[Receipt gaps]\n${lines.join("\n")}`;
}
