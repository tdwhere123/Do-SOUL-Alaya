import { versionedPinKey } from "@do-soul/alaya-core";
import {
  GapLegalActionSchema, PhysicalByteIntervalSchema, RecallLabelSchema, ScopeInventoryPinSchema, SemanticStatusSchema, TaskObservationGapSchema, bridgeRecallQuery,
  type GapLegalAction, type PhysicalByteInterval, type PremiseGoal
} from "@do-soul/alaya-protocol";
import { parseCleanSourceTarget } from "./qa-public-acquisition.js";
import { asPublicRecord, collectOpenPointerRows, collectPublicRecallRows, sourceTargetOf } from "./qa-public-recall.js";
import type { UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";
import type { BuiltTaskEvidenceProposals } from "./qa-task-evidence-proposals.js";
import { parseGuardWitnessSpans } from "./qa-visible-calculation.js";

const MAX_ROUND2_QUERIES = 4;

export interface ParsedTaskDeliveryReceipt {
  readonly workspaceId?: string;
  readonly recoverableOperandPins?: readonly PhysicalByteInterval[];
  readonly recoverableProofPins?: readonly PhysicalByteInterval[];
  readonly semanticStatus?: string;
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
  const top = asPublicRecord(recallResponse);
  const receipt = asPublicRecord(top?.task_delivery_receipt) ?? asPublicRecord(asPublicRecord(top?.execution_receipt)?.task_delivery_receipt);
  const synthesis = asPublicRecord(receipt?.evidence_synthesis);
  const relJoin = asPublicRecord(synthesis?.relational_join);
  const status = SemanticStatusSchema.safeParse(receipt?.semantic_status);
  const recoverable = new Set(toStringArray(receipt?.recoverable_observation_ids));
  const recoverableEdges = new Set(toStringArray(receipt?.recoverable_edge_ids));
  const collectPinnedSpans = (rawEntries: unknown, idField: string, allowedIds: ReadonlySet<string>): PhysicalByteInterval[] | undefined =>
    Array.isArray(rawEntries) ? toRecordArray(rawEntries)
      .filter((entry) => typeof entry[idField] === "string" && allowedIds.has(entry[idField] as string))
      .flatMap((entry) => toRecordArray(entry.spans).flatMap((span) => {
        const pin = PhysicalByteIntervalSchema.safeParse(span);
        return pin.success ? [pin.data] : [];
      })) : undefined;
  const pins = collectPinnedSpans(receipt?.operand_pins, "observation_id", recoverable);
  const edgePins = collectPinnedSpans(receipt?.edge_pins, "edge_id", recoverableEdges);
  const guardPins = parseGuardWitnessSpans(receipt?.guard_conditions);
  const inventoryPins: PhysicalByteInterval[] =
    receipt?.scope_status === "exhausted_under_contract" && Array.isArray(receipt?.scope_inventory_pins)
      ? receipt.scope_inventory_pins.flatMap((rawPin) => {
          const parsed = ScopeInventoryPinSchema.safeParse(rawPin);
          return parsed.success && parsed.data.byte_length > 0
            ? [{
                workspace_id: parsed.data.workspace_id, root_id: parsed.data.root_id,
                source_version: parsed.data.source_version, content_digest: parsed.data.content_digest,
                start_byte: 0, end_byte: parsed.data.byte_length
              }]
            : [];
        })
      : [];
  const proofPins = pins === undefined && edgePins === undefined && guardPins.length === 0 && inventoryPins.length === 0
    ? undefined
    : [...(pins ?? []), ...(edgePins ?? []), ...guardPins, ...inventoryPins];
  return {
    ...(typeof receipt?.workspace_id === "string" ? { workspaceId: receipt.workspace_id } : {}),
    ...(pins === undefined ? {} : { recoverableOperandPins: pins }),
    ...(proofPins === undefined ? {} : { recoverableProofPins: proofPins }),
    ...(status.success ? { semanticStatus: status.data } : {}),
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

/** True when Round 1 is already certified_complete or both receipt and Call-2a report zero pending gaps. */
export function isRound1ReceiptSettled(receipt: ParsedTaskDeliveryReceipt, proposals1: BuiltTaskEvidenceProposals): boolean {
  if (receipt.semanticStatus === undefined || receipt.semanticStatus === "model_conflict" || receipt.rejectedProposals.length > 0) return false;
  if (receipt.semanticStatus === "certified_complete") return true;
  return proposals1.followupQueries.length === 0 &&
    proposals1.directoryRefs.length === 0 &&
    receipt.unopenedDirectoryLabels.length === 0 &&
    receipt.partialBindings.length === 0 &&
    receipt.unresolvedResiduals.length === 0 &&
    receipt.droppedOrStaleObservationIds.length === 0 &&
    receipt.nextActions.length === 0;
}

/** A pinned action omits root_kind. Use a public handle for the same physical pin, including one delivered by an earlier read. */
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
  const handle = parseCleanSourceTarget({ ...target, root_kind: "source_record" });
  if (handle !== undefined) return { source_target: handle, ...window };
  return target.delivery_id !== undefined && RecallLabelSchema.safeParse(target.label).success
    ? { delivery_id: target.delivery_id, label: target.label, ...window } : undefined;
}

/** Dispatch Core's ordered actions first. A residual describes missing evidence and may have no routable target. */
export function collectReceiptReads(input: Readonly<{
  actions: readonly GapLegalAction[];
  proposals: Pick<BuiltTaskEvidenceProposals, "followupQueries" | "directoryRefs">;
  priorQueries: readonly string[];
  workspaceId?: string | undefined;
  dirMenu: readonly UnopenedDirectoryMenuEntry[];
  openedSlotKeys: ReadonlySet<string>;
}>): readonly ReceiptRead[] {
  const dirByRef = new Map(input.dirMenu.map((d) => [d.ref, d]));
  const plans: ReceiptRead[] = [], seenCallKeys = new Set<string>();
  const seenQueries = new Set(input.priorQueries.map((q) => q.trim().toLowerCase()));
  let queryCount = 0;
  const pushQuery = (raw: string): void => {
    const query = raw.trim(), key = query.toLowerCase();
    if (!query || seenQueries.has(key) || queryCount >= MAX_ROUND2_QUERIES) return;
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
  for (const query of input.proposals.followupQueries) pushQuery(query);
  for (const ref of input.proposals.directoryRefs) {
    const entry = dirByRef.get(ref);
    if (entry !== undefined) pushPlan("open_directory", { kind: "delivery_slot", delivery_id: entry.deliveryId, label: entry.label }, { adjacent_turns: 2 });
  }
  return plans;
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
