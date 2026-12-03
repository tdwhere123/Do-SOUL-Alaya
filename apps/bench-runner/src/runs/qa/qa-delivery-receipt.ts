import { GapLegalActionSchema, SemanticStatusSchema, TaskObservationGapSchema,
  type GapLegalAction, type PhysicalByteInterval, type PremiseGoal } from "@do-soul/alaya-protocol";
import { asPublicRecord } from "./qa-public-recall.js";
import { calculationProofPins, operandProofPins, readCalculationProofBundle, readReaderTaskReceipt } from "./qa-visible-calculation.js";

export interface ParsedTaskDeliveryReceipt {
  readonly workspaceId?: string;
  readonly recoverableOperandPins?: readonly PhysicalByteInterval[];
  readonly recoverableProofPins?: readonly PhysicalByteInterval[];
  readonly semanticStatus?: string;
  readonly scopeOpen: boolean;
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
    scopeOpen: receipt?.scope_status === "open",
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
export function isRound1ReceiptSettled(receipt: ParsedTaskDeliveryReceipt, premiseGoals?: readonly PremiseGoal[]): boolean {
  if (receipt.semanticStatus === undefined || receipt.semanticStatus === "model_conflict" || receipt.rejectedProposals.length > 0) return false;
  if (receipt.semanticStatus === "certified_complete") return true;
  // A partial page can exhaust its action list immediately after a native read.
  // An open scope leaves that read's new bytes available for grounding.
  if (receipt.scopeOpen && (receipt.openActionsTaken ?? 0) > 0) return false;
  if (premiseGoals?.some((goal) => !receipt.goalSatisfaction.some((result) => result.goal_id === goal.goal_id && result.status === "witnessed"))) return false;
  return receipt.unopenedDirectoryLabels.length === 0 && receipt.partialBindings.length === 0 &&
    receipt.unresolvedResiduals.length === 0 && receipt.droppedOrStaleObservationIds.length === 0 && receipt.nextActions.length === 0;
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
