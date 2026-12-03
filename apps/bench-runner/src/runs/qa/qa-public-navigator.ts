import {
  CallerTaskEvidenceRequestSchema, RecallLabelSchema, TASK_EVIDENCE_MAX_OBSERVATION_STEPS,
  type CallerQueryCoordinates, type CallerTaskEvidenceRequest
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { adaptCoordinatesForQuery, planPublicRecallNavigation, type NavigationPlan } from "./qa-contract-compiler.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { asPublicRecord, collectDeliveredLabelsForRecall, collectDirectoryRows } from "./qa-public-recall.js";
import {
  canonicalBridgeQuery, createPublicQaPointerAcquisition, executeReceiptReads,
  isCancellationError, isCompletedPointerRead, openTrackedPublicQaPointer, recoverableTaskCode,
  type PublicQaAcquisitionStats, type RecoverableTaskCode
} from "./qa-receipt-feedback.js";
import { formatReceiptGapsBlock, inspectTaskDeliveryReceipt, isRound1ReceiptSettled } from "./qa-delivery-receipt.js";
import { packDeliveredPassagesForReader } from "./qa-session-passage-pack.js";
import { collectCandidateSpanMenu, surfaceTokenSet } from "./qa-span-menu.js";
import { filterResponseToUncoveredSourceBytes, unseenGroundingSpan } from "./qa-source-novelty.js";
import {
  TASK_EVIDENCE_MAX_DELIVERY_BYTES, buildTaskEvidenceContractRequest, buildTaskEvidenceProposals, mergeTaskEvidenceRequests
} from "./qa-task-evidence-proposals.js";
import { mergeVerifiedExcerpts, type QaVerifiedExcerpt } from "./qa-verbatim-excerpts.js";
export { adaptCoordinatesForQuery, planPublicRecallNavigation, type NavigationPlan };
const MAX_OPEN_POINTER_TOTAL = 12, DISCOVERY_POINTER_BUDGET = 6;
const ROUND1_OBSERVATION_STEPS = 4, ROUND2_OBSERVATION_STEPS = 2;
function residualBridgeHints(
  hints: NavigationPlan["bridgeHints"], receipt: ReturnType<typeof inspectTaskDeliveryReceipt>
): NavigationPlan["bridgeHints"] {
  if (receipt.semanticStatus === undefined) return hints;
  const pending = new Set<string>();
  for (const action of receipt.nextActions) {
    if (action.kind !== "bridge_recall") continue;
    const key = canonicalBridgeQuery(action.query_hint);
    if (key.length > 0) pending.add(key);
  }
  return hints.filter((hint) => pending.has(canonicalBridgeQuery(hint.query_hint)));
}
function withoutStaleDiscoveryBridges(req: CallerTaskEvidenceRequest, steps: number): CallerTaskEvidenceRequest {
  const { bridge_hints: _stale, ...rest } = req;
  return CallerTaskEvidenceRequestSchema.parse({ ...rest, max_observation_steps: steps });
}
type ProposalRecovery = Readonly<{ proposalRecovery: "contract_only" | "retained_first_round"; proposalRecoveryCode: RecoverableTaskCode; retained_first_round?: boolean }>;
const navigationTimings = () => ({
  initial_recall_ms: 0, planner_ms: 0, discovery_recall_ms: 0, discovery_reads_ms: 0, grounding1_ms: 0,
  round1_recall_ms: 0, round2_reads_ms: 0, grounding2_ms: 0, round2_recall_ms: 0
});
export interface PublicQaNavigationStats extends PublicQaAcquisitionStats, Partial<ProposalRecovery> {
  readonly plannerStatus: "ok" | "fallback"; readonly bridgeRecallCalls: number; readonly issuedSpansOffered: number;
  readonly admittedProposalsSent: number; readonly proposalStatus: "ok" | "empty" | "fallback"; readonly round2PartialRecoveryCode?: RecoverableTaskCode;
  readonly timings: Readonly<ReturnType<typeof navigationTimings>>;
  readonly round2Skipped: boolean;
  readonly packedDroppedCount: number;
  readonly packedDroppedRootIds: readonly string[];
}

function directoryReads(
  initialRecall: unknown, discoveryRecall: unknown, plan: NavigationPlan, focus: ReadonlySet<string>,
  unopenedLabels: readonly string[]
): readonly { delivery_id: string; label: string }[] {
  const initialId = asPublicRecord(initialRecall)?.delivery_id;
  const discoveryId = asPublicRecord(discoveryRecall)?.delivery_id;
  const explicit = typeof initialId === "string" ? plan.directoryLabels.map((label) => ({ delivery_id: initialId, label })) : [];
  if (typeof discoveryId !== "string" || discoveryRecall === initialRecall) return explicit;
  const delivered = collectDeliveredLabelsForRecall(discoveryRecall);
  const unopened = new Set(unopenedLabels);
  const fresh = collectDirectoryRows(discoveryRecall).flatMap((row) => {
    const label = RecallLabelSchema.safeParse(row.label);
    if (!label.success || delivered.has(label.data)) return [];
    const date = typeof row.date === "string" ? row.date.slice(0, 10) : undefined;
    const inWindow = date !== undefined && plan.queryCoordinates?.question_time?.intervals.some((iv) => iv.start <= date && date <= iv.end);
    const matches = [...surfaceTokenSet(typeof row.line === "string" ? row.line : "")].filter((token) => focus.has(token)).length;
    if (!unopened.has(label.data) && !(inWindow && matches > 0)) return [];
    return [{ label: label.data, score: matches + (inWindow ? 4 : 0) }];
  }).sort((a, b) => b.score - a.score).map(({ label }) => ({ delivery_id: discoveryId, label }));
  return [...fresh, ...explicit];
}

function citedSpanIds(excerpts: readonly QaVerifiedExcerpt[], task: CallerTaskEvidenceRequest): Set<string> {
  const ids = new Set(excerpts.map((excerpt) => excerpt.spanId));
  for (const proposal of task.observation_proposals ?? []) {
    ids.add(proposal.mention_span_id);
    for (const id of proposal.supporting_span_ids ?? []) ids.add(id);
    if (proposal.temporal_reading.kind === "interval") ids.add(proposal.temporal_reading.time_span_id);
  }
  return ids;
}
export interface PublicQaNavigationResult {
  readonly initialRecall: unknown; readonly bridgeResponses: readonly unknown[]; readonly pointerResponses: readonly unknown[];
  readonly priorEvidenceRecalls?: readonly unknown[];
  readonly finalRecall: unknown; readonly taskEvidence: CallerTaskEvidenceRequest; readonly distilledPassages: readonly QaDeliveredCandidate[];
  readonly pinnedObjectIds: ReadonlySet<string>; readonly stats: PublicQaNavigationStats;
  readonly verifiedExcerpts: readonly QaVerifiedExcerpt[];
}
export interface RunPublicQaNavigationInput {
  readonly question: string; readonly questionDate: string; readonly isoClock?: string; readonly workspaceId?: string;
  readonly chat: QaChatFn; readonly runRecall: (args: Record<string, unknown>) => Promise<unknown>; readonly runOpenPointer: (args: Record<string, unknown>) => Promise<unknown>;
}
function buildPublicRecallArgs(
  query: string, isoClock: string | undefined, maxResults: number,
  options?: Readonly<{ includeIssuedSpans?: boolean; queryCoordinates?: CallerQueryCoordinates; taskEvidence?: CallerTaskEvidenceRequest; responseView?: "passage" | "full" }>
): Record<string, unknown> {
  return {
    query, ...(isoClock === undefined || isoClock.length === 0 ? {} : { source_observed_at: isoClock }),
    max_results: maxResults, scope_class: "project", enumeration_policy: "native_query",
    result_kind_view: "source_only", response_view: options?.responseView ?? "passage",
    ...(options?.includeIssuedSpans === true ? { include_issued_spans: true } : {}),
    ...(options?.queryCoordinates === undefined ? {} : { query_coordinates: options.queryCoordinates }), ...(options?.taskEvidence === undefined ? {} : { task_evidence: options.taskEvidence }),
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
  const runPage = (te: CallerTaskEvidenceRequest, maxResults: number) => previous !== undefined ? input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, maxResults, { ...opts, includeIssuedSpans: true, taskEvidence: te })) : runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, maxResults, { ...opts, taskEvidence: te });
  try {
    return { response: await runPage(taskEvidence, 20), effective: taskEvidence };
  } catch (error) {
    const code = recoverableTaskCode(error);
    if (previous !== undefined && code !== undefined) {
      return { ...previous, recovery: { proposalRecovery: "retained_first_round", proposalRecoveryCode: code, retained_first_round: true } };
    }
    const proposalCount = taskEvidence.observation_proposals?.length ?? 0;
    if (code === "RESOURCE_EXHAUSTED" && proposalCount === 0) {
      const hints = taskEvidence.bridge_hints?.length ? { bridge_hints: taskEvidence.bridge_hints } : {};
      if (taskEvidence.max_delivery_bytes !== undefined) {
        try {
          const withoutBytes = CallerTaskEvidenceRequestSchema.parse({
            mode: "select", max_observation_steps: taskEvidence.max_observation_steps ?? TASK_EVIDENCE_MAX_OBSERVATION_STEPS,
            contract: taskEvidence.contract, ...hints
          });
          return {
            response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, { ...opts, taskEvidence: withoutBytes }),
            effective: withoutBytes, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: "RESOURCE_EXHAUSTED" }
          };
        } catch (err2) {
          if (recoverableTaskCode(err2) !== "RESOURCE_EXHAUSTED") throw err2;
        }
      }
      if ((taskEvidence.max_observation_steps ?? 0) > 0) {
        const stripped = CallerTaskEvidenceRequestSchema.parse({
          mode: "select", max_observation_steps: 0, contract: taskEvidence.contract
        });
        return {
          response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, { ...opts, taskEvidence: stripped }),
          effective: stripped, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: "RESOURCE_EXHAUSTED" }
        };
      }
      throw error;
    }
    if ((code !== "VALIDATION" && code !== "RESOURCE_EXHAUSTED") || proposalCount === 0) throw error;
    const proposals = taskEvidence.observation_proposals ?? [];
    if (code === "RESOURCE_EXHAUSTED" && proposals.length > 6) {
      const kept = proposals.slice(0, 6), ids = new Set(kept.map((p) => p.observation_id));
      const trimmed = CallerTaskEvidenceRequestSchema.parse({
        ...taskEvidence, observation_proposals: kept,
        ...(taskEvidence.equality_proposals ? { equality_proposals: taskEvidence.equality_proposals.filter((e) => ids.has(e.left_observation_id) && ids.has(e.right_observation_id)) } : {}),
        ...(taskEvidence.difference_proposals ? { difference_proposals: taskEvidence.difference_proposals.filter((e) => ids.has(e.left_observation_id) && ids.has(e.right_observation_id)) } : {})
      });
      try { return { response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 16, { ...opts, taskEvidence: trimmed }), effective: trimmed }; }
      catch { /* contract-only */ }
    }
    const hints = taskEvidence.bridge_hints?.length ? { bridge_hints: taskEvidence.bridge_hints } : {};
    const withBytes = CallerTaskEvidenceRequestSchema.parse({
      mode: "select", max_observation_steps: TASK_EVIDENCE_MAX_OBSERVATION_STEPS, max_delivery_bytes: TASK_EVIDENCE_MAX_DELIVERY_BYTES,
      contract: taskEvidence.contract, ...hints
    });
    try {
      return { response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, { ...opts, taskEvidence: withBytes }), effective: withBytes, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: code } };
    } catch (err2) {
      if (recoverableTaskCode(err2) !== "RESOURCE_EXHAUSTED") throw err2;
      const withoutBytes = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: TASK_EVIDENCE_MAX_OBSERVATION_STEPS, contract: taskEvidence.contract, ...hints });
      try {
        return { response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, { ...opts, taskEvidence: withoutBytes }), effective: withoutBytes, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: "RESOURCE_EXHAUSTED" } };
      } catch (err3) {
        if (recoverableTaskCode(err3) !== "RESOURCE_EXHAUSTED") throw err3;
        const stripped = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: 0, contract: taskEvidence.contract });
        return { response: await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, { ...opts, taskEvidence: stripped }), effective: stripped, recovery: { proposalRecovery: "contract_only", proposalRecoveryCode: "RESOURCE_EXHAUSTED" } };
      }
    }
  }
}
/** Executes a thin 2-round real MCP loop: public recall, Core task_evidence, optional receipt.next_actions. */
export async function runPublicQaNavigation(input: RunPublicQaNavigationInput): Promise<PublicQaNavigationResult> {
  const timings = navigationTimings();
  const timed = async <T>(phase: keyof typeof timings, action: () => Promise<T>): Promise<T> => {
    const start = performance.now();
    try { return await action(); }
    finally { timings[phase] += performance.now() - start; }
  };
  const initialRecall = await timed("initial_recall_ms", () => runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24));
  const plan = await timed("planner_ms", () => planPublicRecallNavigation({
    question: input.question, questionDate: input.questionDate,
    ...(input.isoClock === undefined ? {} : { isoClock: input.isoClock }), initialRecall, chat: input.chat
  }));
  const finalCoords = adaptCoordinatesForQuery(plan.queryCoordinates, input.question);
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
  const pointerAcq = createPublicQaPointerAcquisition();
  const bridgeResponses: unknown[] = [];
  const executedBridgeQueries: string[] = [];
  let discoveryRecall: unknown = initialRecall;
  if (plan.status !== "fallback") await timed("discovery_recall_ms", async () => {
    const discoveryReq = buildTaskEvidenceContractRequest(plan);
    const discoveryOpts = finalCoords === undefined ? {} : { queryCoordinates: finalCoords };
    try {
      discoveryRecall = await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, {
        ...discoveryOpts, taskEvidence: discoveryReq
      });
    } catch (error) {
      const code = recoverableTaskCode(error);
      if (code === undefined) throw error;
      if (code === "RESOURCE_EXHAUSTED" && discoveryReq.max_delivery_bytes !== undefined) {
        const { max_delivery_bytes: _dropped, ...withoutBytes } = discoveryReq;
        try {
          discoveryRecall = await runRecallWithSpanFallback(input.runRecall, input.question, input.isoClock, 24, {
            ...discoveryOpts, taskEvidence: CallerTaskEvidenceRequestSchema.parse(withoutBytes)
          });
        } catch (err2) {
          if (recoverableTaskCode(err2) === undefined) throw err2;
        }
      }
    }
    if (discoveryRecall !== initialRecall) bridgeResponses.push(discoveryRecall);
  });
  const discoveryReceipt = inspectTaskDeliveryReceipt(discoveryRecall);
  const workspaceId = input.workspaceId ?? discoveryReceipt.workspaceId;
  const focusTokens = surfaceTokenSet([input.question, ...plan.bridgeQueries].join(" "));
  await timed("discovery_reads_ms", async () => {
    if (!discoveryReceipt.scopeExhaustedWithinBudget) {
      const reads = await executeReceiptReads({
        receipt: discoveryReceipt, workspaceId, priorQueries: [input.question],
        priorResponses: [discoveryRecall, initialRecall], pointers: pointerAcq, pointerBudget: DISCOVERY_POINTER_BUDGET,
        maxBridgeQueries: 2, recallBridge, openPointer: openFullPointer
      });
      for (const { query, response } of reads.bridges) { executedBridgeQueries.push(query); bridgeResponses.push(response); }
      for (const { read, response } of reads.pointerReads) {
        if (read.kind === "expand_short_turn") pointerAcq.shortTurnResponseIndices.push(pointerAcq.pointerResponses.length);
        pointerAcq.pointerResponses.push(response);
      }
    }
    let openedDirs = 0;
    for (const { delivery_id: deliveryId, label } of directoryReads(initialRecall, discoveryRecall, plan, focusTokens, discoveryReceipt.unopenedDirectoryLabels)) {
      if (openedDirs >= 2 || pointerAcq.stats.openPointerAttempts >= DISCOVERY_POINTER_BUDGET) break;
      const dirWindow = { adjacent_turns: 2 } as const;
      const dirArgs = { delivery_id: deliveryId, label, byte_budget: 24_576, ...dirWindow };
      const dirResponses = [discoveryRecall, initialRecall, ...bridgeResponses, ...pointerAcq.pointerResponses];
      if (isCompletedPointerRead(pointerAcq, { kind: "open_directory", target: { kind: "delivery_slot", delivery_id: deliveryId, label }, window: dirWindow }, dirArgs, dirResponses, workspaceId)) {
        continue;
      }
      try {
        pointerAcq.pointerResponses.push(await openTrackedPublicQaPointer(pointerAcq, {
          kind: "open_directory", args: dirArgs
        }, openFullPointer, workspaceId, dirResponses));
        openedDirs += 1;
      } catch (error) { if (isCancellationError(error)) throw error; }
    }
    if (discoveryReceipt.semanticStatus === undefined && plan.bridgeQueries.length > 0) {
      const seen = new Set<string>([canonicalBridgeQuery(input.question), ...executedBridgeQueries.map(canonicalBridgeQuery)]);
      let fallbackCalls = 0;
      for (const query of plan.bridgeQueries) {
        if (fallbackCalls >= 2) break;
        const key = canonicalBridgeQuery(query);
        if (key.length === 0 || seen.has(key)) continue;
        seen.add(key); fallbackCalls += 1;
        try {
          const response = await recallBridge(query);
          executedBridgeQueries.push(query); bridgeResponses.push(response);
          pointerAcq.completedBridgeQueries.add(key);
        } catch (error) {
          if (isCancellationError(error) || recoverableTaskCode(error) === undefined) throw error;
        }
      }
    }
  });
  for (const token of surfaceTokenSet(executedBridgeQueries.join(" "))) focusTokens.add(token);
  const menu = collectCandidateSpanMenu(
    [...(discoveryRecall === initialRecall ? [] : [discoveryRecall]), initialRecall, ...bridgeResponses.filter((r) => r !== discoveryRecall)],
    pointerAcq.pointerResponses, focusTokens, undefined, undefined, adjacentPointerActions
  );
  const offeredSpanRanks = new Map(menu.map((span, index) => [span.spanId, index]));
  const discoverySucceeded = discoveryReceipt.semanticStatus !== undefined;
  const proposed = await timed("grounding1_ms", () => buildTaskEvidenceProposals({
    question: input.question, questionDate: input.questionDate, ...plan,
    ...(discoverySucceeded ? {
      maxObservationSteps: ROUND1_OBSERVATION_STEPS,
      bridgeHints: residualBridgeHints(plan.bridgeHints, discoveryReceipt)
    } : {}),
    menu, chat: input.chat
  }));
  const round1Run = await timed("round1_recall_ms", () => runTaskEvidenceRecallWithContractFallback(input, proposed.request, finalCoords));
  const verifiedExcerpts = [...proposed.verifiedExcerpts];
  let effectiveTaskEvidence = round1Run.effective, finalRecall = round1Run.response, offeredSpanCount = menu.length;
  let recovery = round1Run.recovery;
  let round2PartialRecoveryCode: RecoverableTaskCode | undefined;
  let round2Skipped = true;
  const receipt1 = inspectTaskDeliveryReceipt(round1Run.response);
  if (!isRound1ReceiptSettled(receipt1, plan.premiseGoals)) {
    const joinFocusText = [
      ...receipt1.partialBindings.flatMap((pb) => Object.values(asPublicRecord(pb.bindings) ?? {}).filter((v): v is string => typeof v === "string")),
      ...receipt1.unresolvedResiduals.map((r) => r.bound_value).filter((v): v is string => typeof v === "string")
    ].join(" ");
    const round2FocusText = [
      joinFocusText,
      ...(plan.premiseGoals ?? []).flatMap((g) => [...(g.focus_tokens ?? []), g.predicate])
    ].filter((part): part is string => typeof part === "string" && part.length > 0).join(" ");
    const hasNewJoinFocus = [...surfaceTokenSet(joinFocusText)].some((tok) => !focusTokens.has(tok));
    const round2Focus = round2FocusText.length > 0 ? new Set([...focusTokens, ...surfaceTokenSet(round2FocusText)]) : focusTokens;
    const seenMenuSpanIds = new Set(menu.map((m) => m.spanId));
    const preRound1Responses = [
      initialRecall,
      ...(discoveryRecall === initialRecall ? [] : [discoveryRecall]),
      ...bridgeResponses.filter((r) => r !== discoveryRecall),
      ...pointerAcq.pointerResponses
    ];
    const round2WorkspaceId = input.workspaceId ?? receipt1.workspaceId;
    const novelRound1Response = receipt1.openActionsTaken !== undefined
      ? filterResponseToUncoveredSourceBytes(round1Run.response, preRound1Responses, round2WorkspaceId)
      : undefined;
    const round1NativeSpans = novelRound1Response === undefined ? [] : collectCandidateSpanMenu(
      [novelRound1Response], [], round2Focus, seenMenuSpanIds,
      round2FocusText.length > 0 ? new Map([[novelRound1Response, surfaceTokenSet(round2FocusText)]]) : undefined
    );
    const needsReceiptReads = receipt1.nextActions.length > 0;
    if (needsReceiptReads || round1NativeSpans.length > 0) {
      const reads = needsReceiptReads
        ? await timed("round2_reads_ms", () => executeReceiptReads({
          receipt: receipt1, workspaceId: round2WorkspaceId, priorQueries: [input.question, ...executedBridgeQueries],
          priorResponses: [round1Run.response, discoveryRecall, initialRecall, ...bridgeResponses, ...pointerAcq.pointerResponses],
          pointers: pointerAcq, pointerBudget: MAX_OPEN_POINTER_TOTAL, recallBridge, openPointer: openFullPointer
        }))
        : { attemptedBridgeQueries: [], bridges: [], pointerReads: [], directoryRootIds: new Set<string>(), failures: [] };
      const round2PtrResponses: unknown[] = [];
      for (const { query, response } of reads.bridges) { executedBridgeQueries.push(query); bridgeResponses.push(response); }
      for (const { response } of reads.pointerReads) {
        pointerAcq.pointerResponses.push(response);
        round2PtrResponses.push(response);
      }
      const extraFocus = new Map(reads.bridges.map((r2) => [r2.response, surfaceTokenSet(r2.query)]));
      const round1MenuSource = needsReceiptReads && hasNewJoinFocus
        ? round1Run.response
        : novelRound1Response !== undefined && round1NativeSpans.length > 0 ? novelRound1Response : undefined;
      if (round1MenuSource !== undefined && round2FocusText.length > 0) {
        extraFocus.set(round1MenuSource, surfaceTokenSet(round2FocusText));
      }
      const newMenu = collectCandidateSpanMenu(
        [...(round1MenuSource === undefined ? [] : [round1MenuSource]), ...reads.bridges.map(({ response }) => response)],
        round2PtrResponses, round2Focus, seenMenuSpanIds, extraFocus, adjacentPointerActions, unseenGroundingSpan(menu, round2WorkspaceId)
      );
      if (newMenu.length > 0) {
        round2Skipped = false;
        offeredSpanCount += newMenu.length;
        for (const span of newMenu) if (!offeredSpanRanks.has(span.spanId)) offeredSpanRanks.set(span.spanId, offeredSpanRanks.size);
        const receiptGaps = formatReceiptGapsBlock(receipt1, plan.premiseGoals);
        const incremental = await timed("grounding2_ms", () => buildTaskEvidenceProposals({
          question: input.question, questionDate: input.questionDate, ...plan,
          ...(effectiveTaskEvidence.observation_proposals === undefined ? {} : { priorProposals: effectiveTaskEvidence.observation_proposals }),
          ...(receiptGaps.length === 0 ? {} : { receiptGaps }),
          menu: newMenu, chat: input.chat
        }));
        verifiedExcerpts.push(...incremental.verifiedExcerpts);
        if (incremental.count > 0 || incremental.request.equality_proposals?.length || incremental.request.difference_proposals?.length) {
          const merged = withoutStaleDiscoveryBridges(
            mergeTaskEvidenceRequests(effectiveTaskEvidence, incremental.request), ROUND2_OBSERVATION_STEPS
          );
          const round2Run = await timed("round2_recall_ms", () => runTaskEvidenceRecallWithContractFallback(input, merged, finalCoords, round1Run));
          effectiveTaskEvidence = round2Run.effective;
          finalRecall = round2Run.response;
          if (round2Run.recovery !== undefined) recovery = round2Run.recovery;
        }
      }
      round2PartialRecoveryCode = reads.failures.map(({ code }) => code).find((code) => code !== "NOT_FOUND");
    }
  }
  const finalReceipt = finalRecall === round1Run.response ? receipt1 : inspectTaskDeliveryReceipt(finalRecall);
  const proofPins = finalReceipt.recoverableProofPins ?? finalReceipt.recoverableOperandPins;
  const priorEvidenceRecalls = finalRecall !== round1Run.response ? [round1Run.response] : [];
  const packed = packDeliveredPassagesForReader({
    finalRecall, initialRecall, ...(discoveryRecall === initialRecall ? {} : { discoveryRecall }),
    bridgeResponses: bridgeResponses.filter((response) => response !== discoveryRecall), pointerResponses: pointerAcq.pointerResponses,
    protectedSpanIds: citedSpanIds(verifiedExcerpts, effectiveTaskEvidence), offeredSpanRanks,
    openedSlotKeys: pointerAcq.openedSlotKeys, openedSlotCoverage: pointerAcq.openedSlotCoverage,
    ...(priorEvidenceRecalls.length > 0 ? { priorEvidenceRecalls } : {}),
    ...(proofPins === undefined ? {} : { recoverableOperandPins: proofPins }),
    ...(workspaceId === undefined ? {} : { workspaceId }), maxPackedPassages: 24, passageCharBudget: 26_000
  });
  return {
    initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses, finalRecall,
    ...(priorEvidenceRecalls.length > 0 ? { priorEvidenceRecalls } : {}),
    taskEvidence: effectiveTaskEvidence, distilledPassages: packed.passages, pinnedObjectIds: packed.pinnedObjectIds,
    verifiedExcerpts: mergeVerifiedExcerpts(verifiedExcerpts),
    stats: {
      ...pointerAcq.stats, plannerStatus: plan.status, bridgeRecallCalls: bridgeResponses.length, issuedSpansOffered: offeredSpanCount,
      admittedProposalsSent: effectiveTaskEvidence.observation_proposals?.length ?? 0, proposalStatus: proposed.status, ...recovery,
      timings, round2Skipped, packedDroppedCount: packed.droppedCount, packedDroppedRootIds: packed.droppedRootIds,
      ...(round2PartialRecoveryCode === undefined ? {} : { round2PartialRecoveryCode })
    }
  };
}
