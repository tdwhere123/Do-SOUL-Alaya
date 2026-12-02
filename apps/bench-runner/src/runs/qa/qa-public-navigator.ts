import {
  CallerTaskEvidenceRequestSchema, bridgeRecallQuery,
  type CallerQueryCoordinates, type CallerTaskEvidenceRequest, type PremiseGoal
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { convergeQaCandidates } from "./qa-chunked-reader.js";
import {
  adaptCoordinatesForQuery, planPublicRecallNavigation,
  type NavigationPlan
} from "./qa-contract-compiler.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { buildPostMergePinnedExcerpts, compactPostMapDistilledPassages, mergeTopAnchorsWithMapHits, resolveCandidateOrigin } from "./qa-navigator-pack.js";
import {
  acquirePublicQaPassages, collectZeroPrefixCoveredRootIds, hasNewPublicSourceText,
  planAdjacentFrontierContinuations, planPreferredDirectoryOpens,
  recordOpenedPointerSlot, type OpenedSlotCoverage, type PublicQaAcquisitionStats
} from "./qa-public-acquisition.js";
import { asPublicRecord, collectOpenPointerRows } from "./qa-public-recall.js";
import {
  collectReceiptReads, formatReceiptGapsBlock,
  inspectTaskDeliveryReceipt, isRound1ReceiptSettled, receiptPointerArgs, type ParsedTaskDeliveryReceipt
} from "./qa-receipt-feedback.js";
import { packDeliveredPassagesForReader } from "./qa-session-passage-pack.js";
import { collectCandidateSpanMenu, collectUnopenedDirectoryMenu, surfaceTokenSet, type UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";
import {
  buildTaskEvidenceContractRequest, buildTaskEvidenceProposals, MAX_TASK_EVIDENCE_OBSERVATION_STEPS, mergeTaskEvidenceRequests
} from "./qa-task-evidence-proposals.js";

export { adaptCoordinatesForQuery, planPublicRecallNavigation, type NavigationPlan };

const MAX_OPEN_POINTER_TOTAL = 32;
const PRE_GROUNDING_POINTER_BUDGET = MAX_OPEN_POINTER_TOTAL - 4;
const PREFER_ZERO_START_UNDER_BYTES = 18_432;

type RecoverableTaskCode = "VALIDATION" | "RESOURCE_EXHAUSTED";
type RecoverablePointerCode = RecoverableTaskCode | "NOT_FOUND";
type ProposalRecovery = Readonly<{
  proposalRecovery: "contract_only" | "retained_first_round";
  proposalRecoveryCode: RecoverableTaskCode;
  retained_first_round?: boolean;
}>;

export interface PublicQaNavigationStats extends PublicQaAcquisitionStats, Partial<ProposalRecovery> {
  readonly plannerStatus: "ok" | "fallback"; readonly bridgeRecallCalls: number;
  readonly issuedSpansOffered: number; readonly admittedProposalsSent: number;
  readonly proposalStatus: "ok" | "empty" | "fallback";
  readonly round2PartialRecoveryCode?: RecoverableTaskCode;
}
export interface PublicQaNavigationResult {
  readonly initialRecall: unknown; readonly bridgeResponses: readonly unknown[];
  readonly pointerResponses: readonly unknown[]; readonly finalRecall: unknown;
  readonly taskEvidence: CallerTaskEvidenceRequest; readonly distilledPassages: readonly QaDeliveredCandidate[];
  readonly pinnedExcerpts: readonly string[]; readonly pinnedObjectIds: ReadonlySet<string>;
  readonly mapInvoked: boolean; readonly stats: PublicQaNavigationStats;
}
export interface RunPublicQaNavigationInput {
  readonly question: string; readonly questionDate: string; readonly isoClock?: string; readonly workspaceId?: string;
  readonly chat: QaChatFn; readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>;
  readonly runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}

function buildPublicRecallArgs(
  query: string, isoClock: string | undefined, maxResults: number,
  options?: Readonly<{ includeIssuedSpans?: boolean; queryCoordinates?: CallerQueryCoordinates; taskEvidence?: CallerTaskEvidenceRequest; responseView?: "passage" | "full" }>
): Record<string, unknown> {
  return {
    query,
    ...(isoClock === undefined || isoClock.length === 0 ? {} : { source_observed_at: isoClock }),
    max_results: maxResults, scope_class: "project", enumeration_policy: "native_query",
    result_kind_view: "source_only", response_view: options?.responseView ?? "passage",
    ...(options?.includeIssuedSpans === true ? { include_issued_spans: true } : {}),
    ...(options?.queryCoordinates === undefined ? {} : { query_coordinates: options.queryCoordinates }),
    ...(options?.taskEvidence === undefined ? {} : { task_evidence: options.taskEvidence }),
    protocol_version: 1, supports_source_evidence: true
  };
}

type TaskRecallRun = Readonly<{ response: unknown; effective: CallerTaskEvidenceRequest; recovery?: ProposalRecovery }>;

function isCancellationError(error: unknown): boolean {
  if (error === null || typeof error !== "object") return false;
  const name = (error as { readonly name?: unknown }).name;
  const code = asPublicRecord(error)?.code;
  return name === "AbortError" || code === "ABORT_ERR" || code === "ABORTED";
}

function recoverableTaskCode(error: unknown): RecoverableTaskCode | undefined {
  if (isCancellationError(error)) return undefined;
  const code = asPublicRecord(error)?.code;
  return code === "VALIDATION" || code === "RESOURCE_EXHAUSTED" ? code : undefined;
}

function recoverablePointerCode(error: unknown): RecoverablePointerCode | undefined {
  if (isCancellationError(error)) return undefined;
  const code = asPublicRecord(error)?.code;
  return code === "VALIDATION" || code === "RESOURCE_EXHAUSTED" || code === "NOT_FOUND" ? code : undefined;
}

async function runTaskEvidenceRecallWithContractFallback(
  input: RunPublicQaNavigationInput, taskEvidence: CallerTaskEvidenceRequest, coords: CallerQueryCoordinates | undefined, previous?: TaskRecallRun
): Promise<TaskRecallRun> {
  const opts = { includeIssuedSpans: true, responseView: "passage" as const, ...(coords === undefined ? {} : { queryCoordinates: coords }) };
  try {
    return { response: await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...opts, taskEvidence })), effective: taskEvidence };
  } catch (error) {
    const code = recoverableTaskCode(error);
    if (previous !== undefined && code !== undefined) {
      return { ...previous, recovery: { proposalRecovery: "retained_first_round", proposalRecoveryCode: code, retained_first_round: true } };
    }
    if (code !== "VALIDATION" || !taskEvidence.observation_proposals?.length) throw error;
    const contractOnly = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: taskEvidence.contract });
    return {
      response: await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...opts, taskEvidence: contractOnly })),
      effective: contractOnly, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: code }
    };
  }
}

interface HybridPointerAcquisitionState {
  readonly pointerResponses: unknown[]; readonly initialShortTurnIndices: number[];
  readonly stats: { openPointerAttempts: number; openPointerCalls: number; openPointerFailures: number; incompleteContinuations: number; directoryOpens: number; shortTurnExpansions: number };
  readonly openedSlotKeys: Set<string>; readonly openedSlotRootIds: Map<string, string>; readonly openedSlotCoverage: Map<string, OpenedSlotCoverage>;
}

function mergeAcquisitionState(target: HybridPointerAcquisitionState, acq: Awaited<ReturnType<typeof acquirePublicQaPassages>>): void {
  for (const key of acq.openedSlotKeys) target.openedSlotKeys.add(key);
  for (const [key, rootId] of acq.openedSlotRootIds) target.openedSlotRootIds.set(key, rootId);
  for (const [key, cov] of acq.openedSlotCoverage) target.openedSlotCoverage.set(key, cov);
  const baseOffset = target.pointerResponses.length;
  for (const idx of acq.shortTurnResponseIndices ?? []) target.initialShortTurnIndices.push(baseOffset + idx);
  target.pointerResponses.push(...acq.pointerResponses);
  for (const key of ["openPointerAttempts", "openPointerCalls", "openPointerFailures", "incompleteContinuations", "directoryOpens", "shortTurnExpansions"] as const) {
    target.stats[key] += acq.stats[key];
  }
}

async function acquireHybridPointers(input: Readonly<{
  state: HybridPointerAcquisitionState; question: string; initialRecall: unknown; directoryLabels: readonly string[];
  bridgeQueries: readonly string[]; bridgeResponses: readonly unknown[]; openFullPointer: (args: Record<string, unknown>) => Promise<unknown>;
}>): Promise<void> {
  const { state } = input;
  const initialAcq = await acquirePublicQaPassages({
    question: input.question, initialRecall: input.initialRecall,
    preferredDirectoryLabels: input.directoryLabels, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
    maxOpenPointerCalls: Math.min(9, PRE_GROUNDING_POINTER_BUDGET - state.stats.openPointerAttempts),
    runOpenPointer: input.openFullPointer
  });
  mergeAcquisitionState(state, initialAcq);
  for (const [idx, br] of input.bridgeResponses.entries()) {
    const rem = MAX_OPEN_POINTER_TOTAL - 10 - state.stats.openPointerAttempts;
    if (rem <= 0) break;
    mergeAcquisitionState(state, await acquirePublicQaPassages({
      question: `${input.question} ${input.bridgeQueries[idx] ?? ""}`, initialRecall: br, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
      maxOpenPointerCalls: Math.min(2, rem), maxDirectoryOpens: 1, shortTurnFirst: true, runOpenPointer: input.openFullPointer
    }));
  }
}

async function tryOpenTrackedPointer(
  pointerAcq: HybridPointerAcquisitionState, args: Record<string, unknown>,
  kind: "continue_incomplete" | "open_directory" | "expand_short_turn",
  openFullPointer: (args: Record<string, unknown>) => Promise<unknown>, dest: unknown[] = pointerAcq.pointerResponses,
  onRecoverableError?: (code: RecoverablePointerCode) => void
): Promise<unknown> {
  pointerAcq.stats.openPointerAttempts += 1;
  try {
    const resp = await openFullPointer(args);
    dest.push(resp); pointerAcq.stats.openPointerCalls += 1;
    if (kind === "continue_incomplete") pointerAcq.stats.incompleteContinuations += 1;
    else if (kind === "open_directory") pointerAcq.stats.directoryOpens += 1;
    else pointerAcq.stats.shortTurnExpansions += 1;
    recordOpenedPointerSlot(args, resp, pointerAcq.openedSlotKeys, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
    return resp;
  } catch (error) {
    const code = recoverablePointerCode(error);
    if (isCancellationError(error) || (onRecoverableError !== undefined && code === undefined)) throw error;
    pointerAcq.stats.openPointerFailures += 1;
    if (code !== undefined) onRecoverableError?.(code);
    return undefined;
  }
}

function extractResponseRootId(pointerAcq: HybridPointerAcquisitionState, args: Record<string, unknown>, resp: unknown): string | undefined {
  const deliveryId = typeof args.delivery_id === "string" ? args.delivery_id : undefined;
  const label = typeof args.label === "string" ? args.label : undefined;
  const fromSlot = deliveryId && label ? pointerAcq.openedSlotRootIds.get(`${deliveryId}:${label}`) : undefined;
  const rootId = fromSlot ?? asPublicRecord(asPublicRecord(resp)?.target)?.root_id ?? asPublicRecord(collectOpenPointerRows(resp)[0]?.target)?.root_id;
  return typeof rootId === "string" && rootId.length > 0 ? rootId : undefined;
}

async function openDirectoryRefsList(
  pointerAcq: HybridPointerAcquisitionState, selectedDirRefs: readonly string[], dirMenu: readonly UnopenedDirectoryMenuEntry[],
  maxOpens: number, maxBudget: number, openFullPointer: (args: Record<string, unknown>) => Promise<unknown>
): Promise<{ readonly rootIds: Set<string>; readonly responses: unknown[] }> {
  const dirByRef = new Map(dirMenu.map((d) => [d.ref, d]));
  const rootIds = new Set<string>(), prepended: unknown[] = [];
  for (const ref of selectedDirRefs) {
    if (prepended.length >= maxOpens || pointerAcq.stats.openPointerAttempts >= maxBudget) break;
    const entry = dirByRef.get(ref);
    if (entry === undefined) continue;
    const args = { delivery_id: entry.deliveryId, label: entry.label, byte_budget: 24_576, adjacent_turns: 2 };
    const resp = await tryOpenTrackedPointer(pointerAcq, args, "open_directory", openFullPointer, prepended);
    if (resp === undefined) continue;
    const rootId = extractResponseRootId(pointerAcq, args, resp);
    if (rootId !== undefined) rootIds.add(rootId);
  }
  if (prepended.length > 0) pointerAcq.pointerResponses.unshift(...prepended);
  return { rootIds, responses: prepended };
}

async function expandTwoAndThreeHopFrontier(
  pointerAcq: HybridPointerAcquisitionState, maxBudget: number, prependedCount: number,
  openFullPointer: (args: Record<string, unknown>) => Promise<unknown>
): Promise<void> {
  const shiftedPriorityIndices = pointerAcq.initialShortTurnIndices.map((idx) => idx + prependedCount);
  const openedRootIds = collectZeroPrefixCoveredRootIds(pointerAcq.pointerResponses, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
  const rem1 = maxBudget - pointerAcq.stats.openPointerAttempts, hop2Responses: unknown[] = [];
  for (const frontierArgs of rem1 > 0 ? planAdjacentFrontierContinuations(pointerAcq.pointerResponses, openedRootIds, Math.min(6, rem1), shiftedPriorityIndices) : []) {
    await tryOpenTrackedPointer(pointerAcq, frontierArgs, "expand_short_turn", openFullPointer, hop2Responses);
  }
  if (hop2Responses.length > 0) pointerAcq.pointerResponses.push(...hop2Responses);
  const rem2 = maxBudget - pointerAcq.stats.openPointerAttempts;
  const openedAfterHop2 = collectZeroPrefixCoveredRootIds(pointerAcq.pointerResponses, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
  for (const hop3Args of hop2Responses.length > 0 && rem2 > 0 ? planAdjacentFrontierContinuations(hop2Responses, openedAfterHop2, Math.min(4, rem2)) : []) {
    await tryOpenTrackedPointer(pointerAcq, hop3Args, "expand_short_turn", openFullPointer);
  }
}

function collectRound2GapFocusTokens(
  receipt: ParsedTaskDeliveryReceipt, round2Queries: readonly string[], premiseGoals: readonly PremiseGoal[] | undefined
): ReadonlySet<string> {
  const parts: string[] = [...round2Queries];
  for (const action of receipt.nextActions) {
    if (action.kind === "bridge_recall") parts.push(action.query_hint, bridgeRecallQuery(action));
    else if (action.kind === "open_directory_entry") parts.push(...action.matched_tokens);
  }
  const goalById = new Map((premiseGoals ?? []).map((g) => [g.goal_id, g]));
  for (const gap of receipt.unresolvedResiduals) {
    if (typeof gap.bound_value === "string") parts.push(gap.bound_value);
    const goal = typeof gap.goal_id === "string" ? goalById.get(gap.goal_id) : undefined;
    if (goal?.predicate !== undefined) parts.push(goal.predicate);
    if (goal?.focus_tokens !== undefined) parts.push(...goal.focus_tokens);
  }
  for (const pb of receipt.partialBindings) {
    const bindings = asPublicRecord(pb.bindings);
    if (bindings !== undefined) parts.push(...Object.values(bindings).filter((v): v is string => typeof v === "string"));
  }
  return surfaceTokenSet(parts.join(" "));
}

function fillDirectoryRefs(
  chosen: readonly string[], menuEntries: readonly UnopenedDirectoryMenuEntry[], focus: ReadonlySet<string>, maxFill = 3, initialDeliveryId?: string
): readonly string[] {
  const byRef = new Set(menuEntries.map((d) => d.ref)), resolvedChosen: string[] = [], seen = new Set<string>();
  for (const item of chosen) {
    const match = byRef.has(item) ? item
      : menuEntries.find((d) => d.label === item && (initialDeliveryId === undefined || d.deliveryId === initialDeliveryId))?.ref;
    if (match !== undefined && !seen.has(match)) { seen.add(match); resolvedChosen.push(match); }
  }
  if (resolvedChosen.length >= maxFill || menuEntries.length === 0) return resolvedChosen;
  const ranked = menuEntries.map((d, idx) => {
    if (seen.has(d.ref)) return { ref: d.ref, overlap: 0, idx };
    let overlap = 0;
    for (const tok of surfaceTokenSet(d.line)) if (focus.has(tok)) overlap += 1;
    return { ref: d.ref, overlap, idx };
  }).filter((x) => x.overlap >= 2).sort((a, b) => b.overlap - a.overlap || a.idx - b.idx);
  return [...resolvedChosen, ...ranked.slice(0, maxFill - resolvedChosen.length).map((x) => x.ref)];
}

function collectAdmittedObjectKeys(request: CallerTaskEvidenceRequest, recoverableIds: readonly string[], openedSlotRootIds: ReadonlyMap<string, string>): ReadonlySet<string> {
  const keys = new Set<string>();
  const recoverable = new Set(recoverableIds);
  for (const prop of request.observation_proposals ?? []) {
    if (!recoverable.has(prop.observation_id)) continue;
    if (prop.source_target !== undefined) keys.add(prop.source_target.root_id);
    if (prop.delivery_id !== undefined && prop.label !== undefined) {
      const slotKey = `${prop.delivery_id}:${prop.label}`;
      keys.add(slotKey);
      const rootId = openedSlotRootIds.get(slotKey);
      if (rootId !== undefined) keys.add(rootId);
    }
  }
  return keys;
}

async function readFirstTaskPage(input: RunPublicQaNavigationInput, plan: NavigationPlan, coords: CallerQueryCoordinates | undefined): Promise<unknown> {
  if (plan.status === "fallback") return undefined;
  const options = { includeIssuedSpans: true, ...(coords === undefined ? {} : { queryCoordinates: coords }) };
  try {
    return await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 24, {
      ...options, taskEvidence: buildTaskEvidenceContractRequest(plan)
    }));
  } catch (error) {
    if (recoverableTaskCode(error) === undefined) throw error;
    // The coordinate read predates task contracts and can still supply source bytes.
    if (coords === undefined) return undefined;
    return input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 24, options));
  }
}

async function readFirstReceiptActions(input: Readonly<{
  nav: RunPublicQaNavigationInput; seed: unknown; taskPage: unknown; plan: NavigationPlan;
  pointers: HybridPointerAcquisitionState; openFullPointer: (args: Record<string, unknown>) => Promise<unknown>;
  queries: string[]; recalls: unknown[]; directoryRootIds: Set<string>;
}>): Promise<boolean> {
  const { nav, seed, taskPage, plan, pointers, openFullPointer, queries, recalls, directoryRootIds } = input;
  const receipt = inspectTaskDeliveryReceipt(taskPage), workspaceId = nav.workspaceId ?? receipt.workspaceId;
  const page = asPublicRecord(taskPage);
  const wireReceipt = asPublicRecord(page?.task_delivery_receipt) ?? asPublicRecord(asPublicRecord(page?.execution_receipt)?.task_delivery_receipt);
  const exhausted = wireReceipt?.scope_status === "exhausted_under_contract" && wireReceipt.within_wire_budget === true;
  if (exhausted) return true;

  const priorResponses = [seed, taskPage], actionResponses: unknown[] = [];
  for (const read of collectReceiptReads({ actions: receipt.nextActions, workspaceId, openedSlotKeys: pointers.openedSlotKeys, priorQueries: [nav.question] })) {
    if (read.kind === "bridge_recall") {
      const coords = adaptCoordinatesForQuery(plan.queryCoordinates, read.query);
      try {
        const response = await nav.runRecall(buildPublicRecallArgs(read.query, nav.isoClock, 24, {
          includeIssuedSpans: true, ...(coords === undefined ? {} : { queryCoordinates: coords })
        }));
        queries.push(read.query);
        recalls.push(response);
        actionResponses.push(response);
      } catch (error) {
        if (recoverableTaskCode(error) === undefined) throw error;
      }
      continue;
    }
    if (pointers.stats.openPointerAttempts >= PRE_GROUNDING_POINTER_BUDGET) continue;
    const args = receiptPointerArgs(read, [...priorResponses, ...actionResponses], workspaceId);
    if (args === undefined) continue;
    const response = await tryOpenTrackedPointer(pointers, args, read.kind, openFullPointer, undefined, () => undefined);
    if (response === undefined) continue;
    actionResponses.push(response);
    if (read.kind === "open_directory") {
      const rootId = extractResponseRootId(pointers, args, response);
      if (rootId !== undefined) directoryRootIds.add(rootId);
    }
  }
  const nativeSteps = asPublicRecord(wireReceipt?.resource_vector)?.open_actions_taken;
  return hasNewPublicSourceText(actionResponses, priorResponses) ||
    (typeof nativeSteps === "number" && nativeSteps > 0 && hasNewPublicSourceText([taskPage], [seed]));
}

async function acquireFirstRound(
  input: RunPublicQaNavigationInput, initialRecall: unknown, plan: NavigationPlan, coords: CallerQueryCoordinates | undefined,
  openFullPointer: RunPublicQaNavigationInput["runOpenPointer"]
) {
  const taskPage = await readFirstTaskPage(input, plan, coords);
  const round1Queries: string[] = taskPage === undefined ? [] : [input.question];
  const bridgeResponses: unknown[] = taskPage === undefined ? [] : [taskPage];
  const pointerAcq: HybridPointerAcquisitionState = {
    pointerResponses: [], initialShortTurnIndices: [],
    stats: { openPointerAttempts: 0, openPointerCalls: 0, openPointerFailures: 0, incompleteContinuations: 0, directoryOpens: 0, shortTurnExpansions: 0 },
    openedSlotKeys: new Set(), openedSlotRootIds: new Map(), openedSlotCoverage: new Map()
  };
  const firstDirectoryRootIds = new Set<string>();
  const nativeAcquisitionCovered = await readFirstReceiptActions({ nav: input, seed: initialRecall, taskPage, plan, pointers: pointerAcq,
    openFullPointer, queries: round1Queries, recalls: bridgeResponses, directoryRootIds: firstDirectoryRootIds });
  const readQueries = new Set(round1Queries.map((query) => query.toLowerCase()));
  for (const rq of plan.bridgeQueries) {
    if (readQueries.has(rq.toLowerCase())) continue;
    const bridgeCoords = adaptCoordinatesForQuery(plan.queryCoordinates, rq);
    round1Queries.push(rq);
    bridgeResponses.push(await input.runRecall(buildPublicRecallArgs(rq, input.isoClock, 24, { includeIssuedSpans: true, ...(bridgeCoords === undefined ? {} : { queryCoordinates: bridgeCoords }) })));
  }
  const focusTokens = surfaceTokenSet([input.question, ...round1Queries].join(" "));
  if (nativeAcquisitionCovered) {
    for (const { kind, args } of planPreferredDirectoryOpens(initialRecall, plan.directoryLabels)) {
      if (pointerAcq.stats.openPointerAttempts >= PRE_GROUNDING_POINTER_BUDGET) break;
      if (pointerAcq.openedSlotKeys.has(`${String(args.delivery_id)}:${String(args.label)}`)) continue;
      await tryOpenTrackedPointer(pointerAcq, args, kind, openFullPointer);
    }
  } else {
    // Keep the original fallback inputs and its pointer budget when Core adds no text.
    const fallbackQueries = coords === undefined ? plan.bridgeQueries : [input.question, ...plan.bridgeQueries];
    const recalledByQuery = new Map(round1Queries.map((query, index) => [query.toLowerCase(), bridgeResponses[index]]));
    const fallbackResponses = fallbackQueries.map((query) => recalledByQuery.get(query.toLowerCase()));
    await acquireHybridPointers({ state: pointerAcq, question: input.question, initialRecall, directoryLabels: plan.directoryLabels,
      bridgeQueries: fallbackQueries, bridgeResponses: fallbackResponses, openFullPointer });
    const initialDeliveryId = typeof asPublicRecord(initialRecall)?.delivery_id === "string" ? String(asPublicRecord(initialRecall)!.delivery_id) : undefined;
    const preDirMenu = collectUnopenedDirectoryMenu([...fallbackResponses, initialRecall], new Set([...pointerAcq.openedSlotKeys, ...pointerAcq.openedSlotRootIds.keys()]));
    const fallbackFocus = surfaceTokenSet([input.question, ...fallbackQueries].join(" "));
    const preDirRefs = fillDirectoryRefs(plan.directoryLabels, preDirMenu, fallbackFocus, 4, initialDeliveryId);
    const preOpenedDirs = await openDirectoryRefsList(pointerAcq, preDirRefs, preDirMenu, 4, PRE_GROUNDING_POINTER_BUDGET, openFullPointer);
    for (const rootId of preOpenedDirs.rootIds) firstDirectoryRootIds.add(rootId);
    await expandTwoAndThreeHopFrontier(pointerAcq, PRE_GROUNDING_POINTER_BUDGET, preOpenedDirs.responses.length, openFullPointer);
  }
  return { round1Queries, bridgeResponses, pointerAcq, firstDirectoryRootIds, focusTokens };
}

/** Executes 2-round receipt-driven closed-loop public navigation, TaskContract compilation, and packing. */
export async function runPublicQaNavigation(input: RunPublicQaNavigationInput): Promise<PublicQaNavigationResult> {
  const initialRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 24, { includeIssuedSpans: true }));
  const plan = await planPublicRecallNavigation({
    question: input.question, questionDate: input.questionDate,
    ...(input.isoClock === undefined ? {} : { isoClock: input.isoClock }), initialRecall, chat: input.chat
  });
  const queryCoordinates = plan.queryCoordinates;
  const finalCoords = adaptCoordinatesForQuery(queryCoordinates, input.question);
  const adjacentPointerActions = new Map<unknown, Record<string, unknown>>();
  const openFullPointer = async (args: Record<string, unknown>) => {
    const response = await input.runOpenPointer({ ...args, response_view: "full", include_issued_spans: true });
    if (typeof args.adjacent_turns === "number" && args.adjacent_turns > 0) adjacentPointerActions.set(response, args);
    return response;
  };
  const { round1Queries, bridgeResponses, pointerAcq, firstDirectoryRootIds, focusTokens } =
    await acquireFirstRound(input, initialRecall, plan, finalCoords, openFullPointer);
  const menu = collectCandidateSpanMenu([initialRecall, ...bridgeResponses], pointerAcq.pointerResponses, focusTokens, undefined, undefined, adjacentPointerActions);
  const proposalContractOpts = plan;
  const proposed = await buildTaskEvidenceProposals({
    question: input.question, questionDate: input.questionDate, ...proposalContractOpts,
    menu, chat: input.chat
  });

  const round1Run = await runTaskEvidenceRecallWithContractFallback(input, proposed.request, finalCoords);
  let effectiveTaskEvidence = round1Run.effective, finalRecall = round1Run.response, offeredSpanCount = menu.length;
  let recovery = round1Run.recovery;
  let round2PartialRecoveryCode: RecoverableTaskCode | undefined;
  const round2RootIds = new Set<string>();
  const receipt1 = inspectTaskDeliveryReceipt(round1Run.response);

  if (!isRound1ReceiptSettled(receipt1)) {
    const round2TaskFailures: RecoverableTaskCode[] = [];
    const onRound2PointerFailure = (code: RecoverablePointerCode): void => {
      if (code === "VALIDATION" || code === "RESOURCE_EXHAUSTED") round2TaskFailures.push(code);
    };
    const workspaceId = input.workspaceId ?? receipt1.workspaceId;
    const reads = collectReceiptReads({
      actions: receipt1.nextActions, workspaceId,
      openedSlotKeys: pointerAcq.openedSlotKeys, priorQueries: [input.question, ...round1Queries]
    });
    const seenResponses = [round1Run.response, initialRecall, ...bridgeResponses, ...pointerAcq.pointerResponses];
    const round2Queries: string[] = [];
    const round2Recalls: Array<{ readonly query: string; readonly response: unknown }> = [];
    const round2DirPrepended: unknown[] = [], round2OtherPtrs: unknown[] = [];
    for (const read of reads) {
      if (read.kind === "bridge_recall") {
        round2Queries.push(read.query);
        const coords = adaptCoordinatesForQuery(queryCoordinates, read.query);
        try {
          const resp = await input.runRecall(buildPublicRecallArgs(read.query, input.isoClock, 24, { includeIssuedSpans: true, ...(coords === undefined ? {} : { queryCoordinates: coords }) }));
          bridgeResponses.push(resp);
          seenResponses.push(resp);
          round2Recalls.push({ query: read.query, response: resp });
        } catch (error) {
          const code = recoverableTaskCode(error);
          if (code === undefined) throw error;
          round2TaskFailures.push(code);
        }
        continue;
      }
      if (pointerAcq.stats.openPointerAttempts >= MAX_OPEN_POINTER_TOTAL) continue;
      const args = receiptPointerArgs(read, seenResponses, workspaceId);
      if (args === undefined) continue;
      const dest = read.kind === "open_directory" ? round2DirPrepended : round2OtherPtrs;
      const resp = await tryOpenTrackedPointer(pointerAcq, args, read.kind, openFullPointer, dest, onRound2PointerFailure);
      if (resp === undefined) continue;
      seenResponses.push(resp);
      if (read.kind === "open_directory") {
        const rid = extractResponseRootId(pointerAcq, args, resp);
        if (rid !== undefined) round2RootIds.add(rid);
      }
    }
    if (round2DirPrepended.length > 0) pointerAcq.pointerResponses.unshift(...round2DirPrepended);
    if (round2OtherPtrs.length > 0) pointerAcq.pointerResponses.push(...round2OtherPtrs);
    const extraFocusBySource = new Map<unknown, ReadonlySet<string>>();
    for (const r2 of round2Recalls) extraFocusBySource.set(r2.response, surfaceTokenSet(r2.query));
    const round2GapFocus = collectRound2GapFocusTokens(receipt1, round2Queries, plan.premiseGoals);
    if (round2GapFocus.size > 0) {
      for (const resp of [...round2DirPrepended, ...round2OtherPtrs]) extraFocusBySource.set(resp, round2GapFocus);
    }
    const excludeSpanKeys = new Set(menu.map((m) => m.spanId));
    const round2PtrResponses = [...round2DirPrepended, ...round2OtherPtrs];
    const newMenu = collectCandidateSpanMenu([round1Run.response, ...round2Recalls.map((f) => f.response)], round2PtrResponses, focusTokens, excludeSpanKeys, extraFocusBySource, adjacentPointerActions);
    if (newMenu.length > 0) {
      offeredSpanCount += newMenu.length;
      const receiptGaps = formatReceiptGapsBlock(receipt1, plan.premiseGoals);
      const incremental = await buildTaskEvidenceProposals({
        question: input.question, questionDate: input.questionDate, ...proposalContractOpts,
        ...(effectiveTaskEvidence.observation_proposals === undefined ? {} : { priorProposals: effectiveTaskEvidence.observation_proposals }),
        ...(receiptGaps.length === 0 ? {} : { receiptGaps }),
        menu: newMenu, chat: input.chat
      });
      if (incremental.count > 0 || incremental.request.equality_proposals?.length || incremental.request.difference_proposals?.length) {
        const merged = mergeTaskEvidenceRequests(effectiveTaskEvidence, incremental.request);
        const round2Run = await runTaskEvidenceRecallWithContractFallback(input, merged, finalCoords, round1Run);
        effectiveTaskEvidence = round2Run.effective;
        finalRecall = round2Run.response;
        if (round2Run.recovery !== undefined) recovery = round2Run.recovery;
      }
    }
    if (round2TaskFailures.length > 0) {
      round2PartialRecoveryCode = round2TaskFailures[0];
    }
  }

  const finalReceipt = finalRecall === round1Run.response ? receipt1 : inspectTaskDeliveryReceipt(finalRecall);
  const proofPins = finalReceipt.recoverableProofPins ?? finalReceipt.recoverableOperandPins;
  const legacyKeys = finalReceipt.recoverableOperandPins === undefined
    ? collectAdmittedObjectKeys(effectiveTaskEvidence, finalReceipt.recoverableObservationIds, pointerAcq.openedSlotRootIds) : [];
  const admittedRootIds = new Set([...legacyKeys, ...firstDirectoryRootIds, ...round2RootIds]);
  const workspaceId = input.workspaceId ?? finalReceipt.workspaceId;
  const packed = packDeliveredPassagesForReader({
    finalRecall, initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses,
    admittedRootIds, openedSlotKeys: pointerAcq.openedSlotKeys, openedSlotCoverage: pointerAcq.openedSlotCoverage,
    ...(proofPins === undefined ? {} : { recoverableOperandPins: proofPins }),
    ...(workspaceId === undefined ? {} : { workspaceId }), maxPackedPassages: 84
  });
  const totalPackedChars = packed.passages.reduce((sum, item) => sum + item.content.length, 0);
  const shouldRunMap = packed.passages.length > 24 || totalPackedChars > 12_000;
  const converged = shouldRunMap
    ? await convergeQaCandidates({ delivered: packed.passages, question: input.question, questionDate: input.questionDate, chat: input.chat, forceMap: true })
    : { candidates: packed.passages, pinnedExcerpts: [], matchedQuotes: [], mapInvoked: false };
  const proofOpts = proofPins !== undefined && proofPins.length > 0
    ? { recoverableProofPins: proofPins, ...(workspaceId === undefined ? {} : { workspaceId }) } : undefined;
  const rawDistilledPassages = converged.mapInvoked
    ? mergeTopAnchorsWithMapHits(converged.candidates, packed.passages, converged.matchedQuotes, proofOpts) : [...packed.passages];
  const distilledPassages = converged.mapInvoked
    ? compactPostMapDistilledPassages(rawDistilledPassages, packed.tierByObjectId, converged.matchedQuotes, undefined, proofOpts) : rawDistilledPassages;
  if (converged.mapInvoked && totalPackedChars <= 22_000) {
    const seenOrigins = new Set<QaDeliveredCandidate>(distilledPassages.map(resolveCandidateOrigin));
    let chars = distilledPassages.reduce((s, p) => s + p.content.length, 0);
    const unseen = packed.passages.map((p, idx) => ({ p, idx, tier: packed.tierByObjectId.get(p.objectId) ?? 2 }))
      .filter(({ p }) => !seenOrigins.has(p)).sort((a, b) => a.tier - b.tier || a.idx - b.idx);
    for (const { p } of unseen) {
      if (distilledPassages.length < 56 && chars + p.content.length <= 15_500) {
        distilledPassages.push(p); seenOrigins.add(p); chars += p.content.length;
      }
    }
  }
  const pinnedExcerpts = converged.mapInvoked ? buildPostMergePinnedExcerpts(distilledPassages, converged.matchedQuotes, input.questionDate) : [];
  return {
    initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses, finalRecall,
    taskEvidence: effectiveTaskEvidence, distilledPassages, pinnedExcerpts,
    pinnedObjectIds: packed.pinnedObjectIds, mapInvoked: converged.mapInvoked,
    stats: {
      ...pointerAcq.stats, plannerStatus: plan.status, bridgeRecallCalls: bridgeResponses.length,
      issuedSpansOffered: offeredSpanCount, admittedProposalsSent: effectiveTaskEvidence.observation_proposals?.length ?? 0,
      proposalStatus: proposed.status, ...recovery,
      ...(round2PartialRecoveryCode === undefined ? {} : { round2PartialRecoveryCode })
    }
  };
}
