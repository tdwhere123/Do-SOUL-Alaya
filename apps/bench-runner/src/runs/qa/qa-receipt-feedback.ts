import {
  GapLegalActionSchema, TaskObservationGapSchema,
  type GapLegalAction, type PremiseGoal
} from "@do-soul/alaya-protocol";
import { parseCleanSourceTarget } from "./qa-public-acquisition.js";
import { asPublicRecord, collectDirectoryRows, collectPublicRecallRows, sourceTargetOf } from "./qa-public-recall.js";
import type { UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";
import type { BuiltTaskEvidenceProposals } from "./qa-task-evidence-proposals.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_ROUND2_QUERIES = 4;

export interface ParsedTaskDeliveryReceipt {
  readonly semanticStatus?: string;
  readonly recoverableObservationIds: readonly string[];
  readonly droppedOrStaleObservationIds: readonly string[];
  readonly unopenedDirectoryLabels: readonly string[];
  readonly unresolvedResiduals: readonly Record<string, unknown>[];
  readonly partialBindings: readonly Record<string, unknown>[];
  readonly goalSatisfaction: readonly Record<string, unknown>[];
  readonly nextActions: readonly GapLegalAction[];
}

export interface ReceiptOpenPointerPlan {
  readonly kind: "continue_incomplete" | "open_directory" | "expand_short_turn";
  readonly isDirectory: boolean;
  readonly slotKey?: string;
  readonly args: Record<string, unknown>;
}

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
  return {
    ...(typeof receipt?.semantic_status === "string" ? { semanticStatus: receipt.semantic_status } : {}),
    recoverableObservationIds: toStringArray(receipt?.recoverable_observation_ids),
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
  if (receipt.semanticStatus === "certified_complete") return true;
  return proposals1.followupQueries.length === 0 &&
    proposals1.directoryRefs.length === 0 &&
    receipt.unopenedDirectoryLabels.length === 0 &&
    receipt.partialBindings.length === 0 &&
    receipt.unresolvedResiduals.length === 0 &&
    receipt.droppedOrStaleObservationIds.length === 0 &&
    receipt.nextActions.length === 0;
}

/** Collects deduplicated Round-2 recall queries from Call-2a followups, receipt next_actions, and missing premise gaps. */
export function collectReceiptFollowupQueries(
  receipt: ParsedTaskDeliveryReceipt, proposals1: BuiltTaskEvidenceProposals,
  premiseGoals: readonly PremiseGoal[] | undefined, priorQueries: readonly string[]
): readonly string[] {
  const seen = new Set(priorQueries.map((q) => q.trim().toLowerCase()));
  const out: string[] = [];
  const pushQuery = (raw: unknown): void => {
    if (out.length >= MAX_ROUND2_QUERIES || typeof raw !== "string") return;
    const cleaned = raw.trim().slice(0, 160);
    if (cleaned.length < 2 || seen.has(cleaned.toLowerCase())) return;
    seen.add(cleaned.toLowerCase());
    out.push(cleaned);
  };
  for (const fq of proposals1.followupQueries) pushQuery(fq);
  for (const action of receipt.nextActions) {
    if (action.kind !== "bridge_recall") continue;
    const hint = action.query_hint.trim();
    pushQuery(hint.length > 0 ? hint : action.bridge_tokens.join(" "));
  }
  if (out.length === 0) {
    const goalById = new Map((premiseGoals ?? []).map((g) => [g.goal_id, g]));
    for (const gap of receipt.unresolvedResiduals) {
      if (gap.kind !== "missing_join_counterpart" && gap.kind !== "unwitnessed_premise_goal") continue;
      const goal = typeof gap.goal_id === "string" ? goalById.get(gap.goal_id) : undefined;
      const goalText = goal?.predicate ?? goal?.focus_tokens?.join(" ") ?? "";
      const bound = typeof gap.bound_value === "string" ? gap.bound_value : "";
      pushQuery(`${bound} ${goalText}`.trim());
    }
  }
  return out;
}

function buildPointerArgsFromTarget(
  rawTarget: unknown, rootKindById: ReadonlyMap<string, string>, extra: Record<string, unknown>
): Record<string, unknown> | undefined {
  const target = asPublicRecord(rawTarget);
  if (target === undefined) return undefined;
  const deliveryId = typeof target.delivery_id === "string" && target.delivery_id.length > 0 ? target.delivery_id : undefined;
  const label = typeof target.label === "string" && RECALL_LABEL_RE.test(target.label) ? target.label : undefined;
  const isDeliverySlot = target.kind === "delivery_slot";
  if (deliveryId !== undefined && label !== undefined && (isDeliverySlot || extra.start_offset === undefined)) {
    return { delivery_id: deliveryId, label, ...extra };
  }
  const cleanTarget = parseCleanSourceTarget({
    ...target,
    ...(typeof target.root_kind === "string" ? {} : { root_kind: rootKindById.get(String(target.root_id ?? "")) ?? "source_record" })
  });
  if (cleanTarget !== undefined) return { source_target: cleanTarget, ...extra };
  return deliveryId !== undefined && label !== undefined ? { delivery_id: deliveryId, label, ...extra } : undefined;
}

/** Plans Round-2 pointer opens from Call-2a directoryRefs, receipt unopened_directory_labels, next_actions, and residual gaps. */
export function collectReceiptOpenPointerPlans(input: Readonly<{
  receipt: ParsedTaskDeliveryReceipt; proposals1: BuiltTaskEvidenceProposals;
  dirMenu: readonly UnopenedDirectoryMenuEntry[]; recalls: readonly unknown[];
  openedSlotKeys: ReadonlySet<string>; openedRootIds: ReadonlySet<string>;
}>): readonly ReceiptOpenPointerPlan[] {
  const dirByRef = new Map(input.dirMenu.map((d) => [d.ref, d]));
  const rootKindById = new Map<string, string>();
  const rowByRootId = new Map<string, { deliveryId?: string; row: Record<string, unknown> }>();
  const dirSlotsByLabel = new Map<string, { deliveryId: string; label: string }>();
  for (const recall of input.recalls) {
    const rec = asPublicRecord(recall);
    const deliveryId = typeof rec?.delivery_id === "string" && rec.delivery_id.length > 0 ? rec.delivery_id : undefined;
    for (const row of collectPublicRecallRows(recall)) {
      const target = sourceTargetOf(row);
      if (typeof target?.root_id === "string" && typeof target?.root_kind === "string") rootKindById.set(target.root_id, target.root_kind);
      if (typeof target?.root_id === "string" && !rowByRootId.has(target.root_id)) rowByRootId.set(target.root_id, { ...(deliveryId === undefined ? {} : { deliveryId }), row });
    }
    if (deliveryId !== undefined) {
      for (const entry of collectDirectoryRows(recall)) {
        const lbl = typeof entry.label === "string" && RECALL_LABEL_RE.test(entry.label) ? entry.label : undefined;
        if (lbl !== undefined && entry.in_pool !== true && !dirSlotsByLabel.has(lbl)) dirSlotsByLabel.set(lbl, { deliveryId, label: lbl });
      }
    }
  }

  const plans: ReceiptOpenPointerPlan[] = [], seenCallKeys = new Set<string>();
  const pushPlan = (plan: ReceiptOpenPointerPlan): void => {
    if (plan.slotKey !== undefined && input.openedSlotKeys.has(plan.slotKey)) return;
    const key = JSON.stringify(plan.args);
    if (seenCallKeys.has(key)) return;
    seenCallKeys.add(key);
    plans.push(plan);
  };
  const pushDirectorySlot = (deliveryId: string, label: string): void => {
    if (!RECALL_LABEL_RE.test(label)) return;
    pushPlan({
      kind: "open_directory", isDirectory: true, slotKey: `${deliveryId}:${label}`,
      args: { delivery_id: deliveryId, label, byte_budget: 24_576, adjacent_turns: 2 }
    });
  };

  for (const ref of input.proposals1.directoryRefs) {
    const entry = dirByRef.get(ref);
    if (entry !== undefined) pushDirectorySlot(entry.deliveryId, entry.label);
  }
  for (const label of input.receipt.unopenedDirectoryLabels) {
    const entry = input.dirMenu.find((d) => d.label === label) ?? dirSlotsByLabel.get(label);
    if (entry !== undefined) pushDirectorySlot(entry.deliveryId, entry.label);
  }
  for (const action of input.receipt.nextActions) {
    if (action.kind === "open_directory_entry") {
      const deliveryId = action.target.delivery_id;
      const label = action.target.label ?? action.label;
      if (deliveryId !== undefined && RECALL_LABEL_RE.test(label)) {
        pushDirectorySlot(deliveryId, label);
      } else {
        const matched = input.dirMenu.find((d) => d.label === label) ?? dirSlotsByLabel.get(label);
        if (matched !== undefined) pushDirectorySlot(matched.deliveryId, matched.label);
        else if (action.target.kind === "pinned_source") {
          const args = buildPointerArgsFromTarget(action.target, rootKindById, { adjacent_turns: 2, byte_budget: 24_576 });
          if (args !== undefined) pushPlan({ kind: "open_directory", isDirectory: true, args });
        }
      }
    } else if (action.kind === "adjacent_turns") {
      const args = buildPointerArgsFromTarget(action.target, rootKindById, { adjacent_turns: action.adjacent_turns, byte_budget: 24_576 });
      if (args !== undefined) pushPlan({ kind: "expand_short_turn", isDirectory: false, args });
    } else if (action.kind === "open_at") {
      const args = buildPointerArgsFromTarget(action.target, rootKindById, { start_offset: action.byte_offset, byte_budget: 24_576 });
      if (args !== undefined) pushPlan({ kind: "continue_incomplete", isDirectory: false, args });
    }
  }
  for (const gap of input.receipt.unresolvedResiduals) {
    const rootId = typeof gap.root_id === "string" ? gap.root_id : "";
    const hit = rootId.length > 0 ? rowByRootId.get(rootId) : undefined;
    if (hit === undefined) continue;
    const target = sourceTargetOf(hit.row);
    if (gap.kind === "truncated_carrier_boundary") {
      const cov = asPublicRecord(hit.row.coverage);
      const offset = gap.direction === "before" ? 0 : typeof cov?.next_offset === "number" ? cov.next_offset : undefined;
      if (offset === undefined || (offset === 0 && input.openedRootIds.has(rootId))) continue;
      const args = buildPointerArgsFromTarget(target, rootKindById, { start_offset: offset, byte_budget: 24_576 });
      if (args !== undefined) pushPlan({ kind: "continue_incomplete", isDirectory: false, args });
    } else if (gap.kind === "unresolved_collective_or_deictic_referent") {
      const args = buildPointerArgsFromTarget(target, rootKindById, { adjacent_turns: 2, byte_budget: 24_576 });
      if (args !== undefined) pushPlan({ kind: "expand_short_turn", isDirectory: false, args });
    }
  }
  return plans;
}

/** Formats a concise `[Receipt gaps]` section for Call-2b over newly collected Round-2 spans. */
export function formatReceiptGapsBlock(receipt: ParsedTaskDeliveryReceipt, premiseGoals: readonly PremiseGoal[] | undefined): string {
  const lines: string[] = [];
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
