import {
  CallerTaskEvidenceRequestSchema, bridgeRecallQuery,
  type CallerQueryCoordinates, type CallerTaskEvidenceRequest, type PremiseGoal
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { convergeQaCandidates } from "./qa-chunked-reader.js";
import { adaptCoordinatesForQuery, planPublicRecallNavigation, type NavigationPlan } from "./qa-contract-compiler.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { buildPostMergePinnedExcerpts, compactPostMapDistilledPassages, mergeTopAnchorsWithMapHits, resolveCandidateOrigin } from "./qa-navigator-pack.js";
import {
  acquirePublicQaPassages, collectZeroPrefixCoveredRootIds, createPublicQaPointerAcquisition,
  openedPointerRootId, openTrackedPublicQaPointer, planAdjacentFrontierContinuations, planPreferredDirectoryOpens,
  type PlannedOpenPointerCall, type PublicQaAcquisitionStats, type PublicQaPointerAcquisition
} from "./qa-public-acquisition.js";
import { asPublicRecord } from "./qa-public-recall.js";
import {
  buildBridgeRowSkipper, executeReceiptReads, formatReceiptGapsBlock, hasNewReceiptSourceIntervals, inspectTaskDeliveryReceipt,
  isCancellationError, isRound1ReceiptSettled, recoverableTaskCode, type ParsedTaskDeliveryReceipt, type RecoverableTaskCode
} from "./qa-receipt-feedback.js";
import { packDeliveredPassagesForReader } from "./qa-session-passage-pack.js";
import { collectCandidateSpanMenu, collectUnopenedDirectoryMenu, surfaceTokenSet, type UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";
import {
  buildTaskEvidenceContractRequest, buildTaskEvidenceProposals, MAX_TASK_EVIDENCE_OBSERVATION_STEPS, mergeTaskEvidenceRequests
} from "./qa-task-evidence-proposals.js";

export { adaptCoordinatesForQuery, planPublicRecallNavigation, type NavigationPlan };

const MAX_OPEN_POINTER_TOTAL = 32, PRE_GROUNDING_POINTER_BUDGET = MAX_OPEN_POINTER_TOTAL - 4, PREFER_ZERO_START_UNDER_BYTES = 18_432;

type ProposalRecovery = Readonly<{ proposalRecovery: "contract_only" | "retained_first_round"; proposalRecoveryCode: RecoverableTaskCode; retained_first_round?: boolean }>;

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

async function runRecallWithSpanFallback(
  runRecall: RunPublicQaNavigationInput["runRecall"], query: string, isoClock: string | undefined, maxResults: number,
  options?: Readonly<{ queryCoordinates?: CallerQueryCoordinates; taskEvidence?: CallerTaskEvidenceRequest; responseView?: "passage" }>
): Promise<unknown> {
  try {
    return await runRecall(buildPublicRecallArgs(query, isoClock, maxResults, { ...options, includeIssuedSpans: true }));
  } catch (err) {
    const code = recoverableTaskCode(err);
    if (code !== "RESOURCE_EXHAUSTED" && (code !== "VALIDATION" || options?.taskEvidence !== undefined)) throw err;
    return runRecall(buildPublicRecallArgs(query, isoClock, Math.min(maxResults, 16), { ...options, includeIssuedSpans: false }));
  }
}

type TaskRecallRun = Readonly<{ response: unknown; effective: CallerTaskEvidenceRequest; recovery?: ProposalRecovery }>;

async function runTaskEvidenceRecallWithContractFallback(
  input: RunPublicQaNavigationInput, taskEvidence: CallerTaskEvidenceRequest, coords: CallerQueryCoordinates | undefined, previous?: TaskRecallRun
): Promise<TaskRecallRun> {
  const opts = { responseView: "passage" as const, ...(coords === undefined ? {} : { queryCoordinates: coords }) };
  try {
    const response = previous !== undefined
      ? await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...opts, includeIssuedSpans: true, taskEvidence }))
      : await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 20, { ...opts, taskEvidence });
    return { response, effective: taskEvidence };
  } catch (error) {
    const code = recoverableTaskCode(error);
    if (previous !== undefined && code !== undefined) {
      return { ...previous, recovery: { proposalRecovery: "retained_first_round", proposalRecoveryCode: code, retained_first_round: true } };
    }
    if ((code !== "VALIDATION" && code !== "RESOURCE_EXHAUSTED") || !taskEvidence.observation_proposals?.length) throw error;
    if (code === "RESOURCE_EXHAUSTED" && taskEvidence.observation_proposals.length > 6) {
      const kept = taskEvidence.observation_proposals.slice(0, 6), ids = new Set(kept.map((p) => p.observation_id));
      const trimmed = CallerTaskEvidenceRequestSchema.parse({ ...taskEvidence, observation_proposals: kept, ...(taskEvidence.equality_proposals ? { equality_proposals: taskEvidence.equality_proposals.filter((e) => ids.has(e.left_observation_id) && ids.has(e.right_observation_id)) } : {}), ...(taskEvidence.difference_proposals ? { difference_proposals: taskEvidence.difference_proposals.filter((e) => ids.has(e.left_observation_id) && ids.has(e.right_observation_id)) } : {}) });
      try { return { response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 16, { ...opts, taskEvidence: trimmed }), effective: trimmed }; } catch { /* fall through to contractOnly */ }
    }
    const contractOnly = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: taskEvidence.contract });
    return {
      response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 20, { ...opts, taskEvidence: contractOnly }),
      effective: contractOnly, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: code }
    };
  }
}

function mergeAcquisitionState(target: PublicQaPointerAcquisition, acq: Awaited<ReturnType<typeof acquirePublicQaPassages>>): void {
  for (const key of acq.openedSlotKeys) target.openedSlotKeys.add(key);
  for (const [key, rootId] of acq.openedSlotRootIds) target.openedSlotRootIds.set(key, rootId);
  for (const [key, cov] of acq.openedSlotCoverage) target.openedSlotCoverage.set(key, cov);
  const baseOffset = target.pointerResponses.length;
  for (const idx of acq.shortTurnResponseIndices ?? []) target.shortTurnResponseIndices.push(baseOffset + idx);
  target.pointerResponses.push(...acq.pointerResponses);
  for (const key of ["openPointerAttempts", "openPointerCalls", "openPointerFailures", "incompleteContinuations", "directoryOpens", "shortTurnExpansions"] as const) {
    target.stats[key] += acq.stats[key];
  }
}

async function acquireHybridPointers(input: Readonly<{
  state: PublicQaPointerAcquisition; question: string; initialRecall: unknown; directoryLabels: readonly string[];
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

async function openFallbackPointer(
  pointerAcq: PublicQaPointerAcquisition, args: Record<string, unknown>, kind: PlannedOpenPointerCall["kind"],
  openFullPointer: RunPublicQaNavigationInput["runOpenPointer"], dest: unknown[] = pointerAcq.pointerResponses
): Promise<unknown> {
  try {
    const response = await openTrackedPublicQaPointer(pointerAcq, { kind, args }, openFullPointer);
    dest.push(response);
    return response;
  } catch (error) {
    if (isCancellationError(error)) throw error;
    return undefined;
  }
}

async function openDirectoryRefsList(
  pointerAcq: PublicQaPointerAcquisition, selectedDirRefs: readonly string[], dirMenu: readonly UnopenedDirectoryMenuEntry[],
  maxOpens: number, maxBudget: number, openFullPointer: (args: Record<string, unknown>) => Promise<unknown>
): Promise<{ readonly rootIds: Set<string>; readonly responses: unknown[] }> {
  const dirByRef = new Map(dirMenu.map((d) => [d.ref, d]));
  const rootIds = new Set<string>(), prepended: unknown[] = [];
  for (const ref of selectedDirRefs) {
    if (prepended.length >= maxOpens || pointerAcq.stats.openPointerAttempts >= maxBudget) break;
    const entry = dirByRef.get(ref);
    if (entry === undefined) continue;
    const args = { delivery_id: entry.deliveryId, label: entry.label, byte_budget: 24_576, adjacent_turns: 2 };
    const resp = await openFallbackPointer(pointerAcq, args, "open_directory", openFullPointer, prepended);
    if (resp === undefined) continue;
    const rootId = openedPointerRootId(resp);
    if (rootId !== undefined) rootIds.add(rootId);
  }
  if (prepended.length > 0) pointerAcq.pointerResponses.unshift(...prepended);
  return { rootIds, responses: prepended };
}

async function expandTwoAndThreeHopFrontier(
  pointerAcq: PublicQaPointerAcquisition, maxBudget: number, prependedCount: number,
  openFullPointer: (args: Record<string, unknown>) => Promise<unknown>
): Promise<void> {
  const shiftedPriorityIndices = pointerAcq.shortTurnResponseIndices.map((idx) => idx + prependedCount);
  const openedRootIds = collectZeroPrefixCoveredRootIds(pointerAcq.pointerResponses, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
  const rem1 = maxBudget - pointerAcq.stats.openPointerAttempts, hop2Responses: unknown[] = [];
  for (const frontierArgs of rem1 > 0 ? planAdjacentFrontierContinuations(pointerAcq.pointerResponses, openedRootIds, Math.min(6, rem1), shiftedPriorityIndices) : []) {
    await openFallbackPointer(pointerAcq, frontierArgs, "expand_short_turn", openFullPointer, hop2Responses);
  }
  if (hop2Responses.length > 0) pointerAcq.pointerResponses.push(...hop2Responses);
  const rem2 = maxBudget - pointerAcq.stats.openPointerAttempts;
  const openedAfterHop2 = collectZeroPrefixCoveredRootIds(pointerAcq.pointerResponses, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
  for (const hop3Args of hop2Responses.length > 0 && rem2 > 0 ? planAdjacentFrontierContinuations(hop2Responses, openedAfterHop2, Math.min(4, rem2)) : []) {
    await openFallbackPointer(pointerAcq, hop3Args, "expand_short_turn", openFullPointer);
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
  const options = coords === undefined ? {} : { queryCoordinates: coords };
  try {
    return await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, {
      ...options, taskEvidence: buildTaskEvidenceContractRequest(plan)
    });
  } catch (error) {
    if (recoverableTaskCode(error) === undefined) throw error;
    if (coords === undefined) return undefined;
    return runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, options);
  }
}

async function acquireFirstRound(
  input: RunPublicQaNavigationInput, initialRecall: unknown, plan: NavigationPlan, coords: CallerQueryCoordinates | undefined,
  recallBridge: (query: string) => Promise<unknown>, openFullPointer: RunPublicQaNavigationInput["runOpenPointer"], adjacentPointerActions: ReadonlyMap<unknown, Record<string, unknown>>
) {
  const taskPage = await readFirstTaskPage(input, plan, coords);
  const round1Queries: string[] = taskPage === undefined ? [] : [input.question];
  const bridgeResponses: unknown[] = taskPage === undefined ? [] : [taskPage];
  const receiptBridgeResponses: unknown[] = [], plannerBridgeResponses: unknown[] = [];
  const pointerAcq = createPublicQaPointerAcquisition();
  const receipt = inspectTaskDeliveryReceipt(taskPage), workspaceId = input.workspaceId ?? receipt.workspaceId;
  let firstDirectoryRootIds = new Set<string>(), nativeAcquisitionCovered = receipt.scopeExhaustedWithinBudget;
  if (!nativeAcquisitionCovered) {
    const priorResponses = [initialRecall, taskPage];
    const reads = await executeReceiptReads({ receipt, workspaceId, priorQueries: [input.question], priorResponses,
      pointers: pointerAcq, pointerBudget: PRE_GROUNDING_POINTER_BUDGET, recallBridge, openPointer: openFullPointer });
    receiptBridgeResponses.push(...reads.bridges.map(({ response }) => response));
    round1Queries.push(...reads.bridges.map(({ query }) => query));
    bridgeResponses.push(...receiptBridgeResponses);
    for (const { read, response } of reads.pointerReads) {
      if (read.kind === "expand_short_turn") pointerAcq.shortTurnResponseIndices.push(pointerAcq.pointerResponses.length);
      pointerAcq.pointerResponses.push(response);
    }
    firstDirectoryRootIds = reads.directoryRootIds;
    nativeAcquisitionCovered = hasNewReceiptSourceIntervals([...receiptBridgeResponses, ...pointerAcq.pointerResponses], priorResponses, workspaceId, receipt.recoverableProofPins) ||
      ((receipt.openActionsTaken ?? 0) > 0 && hasNewReceiptSourceIntervals([taskPage], [initialRecall], workspaceId, receipt.recoverableProofPins));
  }
  const readQueries = new Set(round1Queries.map((query) => query.toLowerCase()));
  for (const rq of plan.bridgeQueries) {
    if (readQueries.has(rq.toLowerCase())) continue;
    try {
      const br = await recallBridge(rq);
      round1Queries.push(rq); plannerBridgeResponses.push(br); bridgeResponses.push(br);
    } catch (err) {
      if (recoverableTaskCode(err) === undefined) throw err;
    }
  }
  if (coords?.question_time !== undefined && (coords.evidence_conditions?.length ?? 0) > 0) {
    try {
      const timed = await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, { queryCoordinates: { question_time: coords.question_time } });
      plannerBridgeResponses.push(timed); bridgeResponses.push(timed);
    } catch (err) { if (recoverableTaskCode(err) === undefined) throw err; }
  }
  const focusTokens = surfaceTokenSet([input.question, ...round1Queries].join(" "));
  if (nativeAcquisitionCovered) {
    for (const { kind, args } of planPreferredDirectoryOpens(initialRecall, plan.directoryLabels)) {
      if (pointerAcq.stats.openPointerAttempts >= PRE_GROUNDING_POINTER_BUDGET) break;
      if (pointerAcq.openedSlotKeys.has(`${String(args.delivery_id)}:${String(args.label)}`)) continue;
      await openFallbackPointer(pointerAcq, args, kind, openFullPointer);
    }
    if (!receipt.scopeExhaustedWithinBudget) {
      const initialSkip = buildBridgeRowSkipper({
        priorPages: [taskPage, ...pointerAcq.pointerResponses], currentPage: initialRecall, pointerResponses: pointerAcq.pointerResponses,
        adjacentPointerActions, workspaceId, ...(receipt.recoverableProofPins === undefined ? {} : { receiptPins: receipt.recoverableProofPins })
      });
      const initialRem = Math.min(5, Math.max(0, PRE_GROUNDING_POINTER_BUDGET - pointerAcq.stats.openPointerAttempts));
      if (initialRem > 0) {
        mergeAcquisitionState(pointerAcq, await acquirePublicQaPassages({
          question: input.question, initialRecall, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
          maxOpenPointerCalls: initialRem, maxDirectoryOpens: 1, shortTurnFirst: true, onlyWireSignaledContinuity: true,
          skipCandidate: initialSkip, runOpenPointer: openFullPointer
        }));
      }
      const seenBridgePages: unknown[] = [];
      for (const br of [...receiptBridgeResponses, ...plannerBridgeResponses]) {
        const rem = MAX_OPEN_POINTER_TOTAL - 10 - pointerAcq.stats.openPointerAttempts;
        if (rem <= 0) break;
        const skipCandidate = buildBridgeRowSkipper({
          priorPages: [initialRecall, taskPage, ...seenBridgePages, ...pointerAcq.pointerResponses], currentPage: br, pointerResponses: pointerAcq.pointerResponses,
          adjacentPointerActions, workspaceId, ...(receipt.recoverableProofPins === undefined ? {} : { receiptPins: receipt.recoverableProofPins })
        });
        mergeAcquisitionState(pointerAcq, await acquirePublicQaPassages({
          question: input.question, initialRecall: br, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
          maxOpenPointerCalls: Math.min(2, rem), maxDirectoryOpens: 0, shortTurnFirst: true, onlyWireSignaledContinuity: true, skipCandidate, runOpenPointer: openFullPointer
        }));
        seenBridgePages.push(br);
      }
      await expandTwoAndThreeHopFrontier(pointerAcq, PRE_GROUNDING_POINTER_BUDGET, 0, openFullPointer);
    }
  } else {
    // Keep the original fallback inputs when returned slices do not establish physical progress.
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
  const initialRecall = await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24);
  const plan = await planPublicRecallNavigation({
    question: input.question, questionDate: input.questionDate,
    ...(input.isoClock === undefined ? {} : { isoClock: input.isoClock }), initialRecall, chat: input.chat
  });
  const queryCoordinates = plan.queryCoordinates;
  const finalCoords = adaptCoordinatesForQuery(queryCoordinates, input.question);
  const recallBridge = (query: string) => runRecallWithSpanFallback(input.runRecall, query, input.isoClock, 24);
  const adjacentPointerActions = new Map<unknown, Record<string, unknown>>();
  const openFullPointer = async (args: Record<string, unknown>) => {
    let response: unknown;
    try {
      response = await input.runOpenPointer({ ...args, response_view: "full", include_issued_spans: true });
    } catch (err) {
      if (recoverableTaskCode(err) !== "RESOURCE_EXHAUSTED") throw err;
      response = await input.runOpenPointer({ ...args, response_view: "full", include_issued_spans: false });
    }
    if (typeof args.adjacent_turns === "number" && args.adjacent_turns > 0) adjacentPointerActions.set(response, args);
    return response;
  };
  const { round1Queries, bridgeResponses, pointerAcq, firstDirectoryRootIds, focusTokens } =
    await acquireFirstRound(input, initialRecall, plan, finalCoords, recallBridge, openFullPointer, adjacentPointerActions);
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
  let round2RootIds: ReadonlySet<string> = new Set();
  const receipt1 = inspectTaskDeliveryReceipt(round1Run.response);

  if (!isRound1ReceiptSettled(receipt1)) {
    const workspaceId = input.workspaceId ?? receipt1.workspaceId;
    const reads = await executeReceiptReads({ receipt: receipt1, workspaceId, priorQueries: [input.question, ...round1Queries],
      priorResponses: [round1Run.response, initialRecall, ...bridgeResponses, ...pointerAcq.pointerResponses],
      pointers: pointerAcq, pointerBudget: MAX_OPEN_POINTER_TOTAL, recallBridge, openPointer: openFullPointer
    });
    const round2Queries = reads.attemptedBridgeQueries, round2Recalls = reads.bridges;
    const round2DirPrepended: unknown[] = [], round2OtherPtrs: unknown[] = [];
    for (const { read, response } of reads.pointerReads) {
      const dest = read.kind === "open_directory" ? round2DirPrepended : round2OtherPtrs;
      dest.push(response);
    }
    bridgeResponses.push(...round2Recalls.map(({ response }) => response));
    round2RootIds = reads.directoryRootIds;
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
    const newMenu = collectCandidateSpanMenu(round2Recalls.map(({ response }) => response), round2PtrResponses, focusTokens, excludeSpanKeys, extraFocusBySource, adjacentPointerActions);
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
    round2PartialRecoveryCode = reads.failures.map(({ code }) => code).find((code) => code !== "NOT_FOUND");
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
  if (converged.mapInvoked) {
    const seenOrigins = new Set<QaDeliveredCandidate>(distilledPassages.map(resolveCandidateOrigin));
    let chars = distilledPassages.reduce((s, p) => s + p.content.length, 0);
    const backfill = packed.passages
      .map((p, idx) => ({ p, idx, tier: packed.tierByObjectId.get(p.objectId) ?? 2 }))
      .filter(({ p, tier }) => (tier === 0 || tier === 1) && !seenOrigins.has(p))
      .sort((a, b) => a.tier - b.tier || a.idx - b.idx);
    for (const { p } of backfill) {
      if (distilledPassages.length < 22 && chars + p.content.length <= 14_000) {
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
