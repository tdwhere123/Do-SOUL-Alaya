import {
  QuestionTimeIntervalSchema,
  type CallerTaskEvidenceRequest,
  type GroundedObservation,
  type HostSpanCatalog,
  type SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import {
  asPublicRecord, collectDirectoryRows, collectOpenPointerRows, collectResponseRows, publicRecallContentText,
  recallOffersTaskEvidenceSurface, rowHasSourceEvidencePin, sourceTargetOf
} from "./qa-public-recall.js";
import { admitGroundingProposal, buildCallerTaskEvidence, type GroundingAdmission } from "./qa-task-evidence-admission.js";
import {
  catalogSliceKey, deduplicateHostSpanCatalogs, extractCatalogListFromResponse,
  groundingSystemPrompt, groundingUserPrompt, indexGroundingCatalogs,
  issuedSpanPromptLines, parseGroundingProposal, publicDirectorySummary, type GroundingCatalogs, type GroundingProposal
} from "./qa-task-evidence-catalog.js";
import { runChunkedGroundedRecall } from "./qa-focused-chunk-extraction.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})(?:$|T)/u;
const PRE_CORPUS_WINDOW_GUARD_MS = 180 * 86_400_000;

export interface QuestionTimeIntervalArg { readonly start: string; readonly end: string }
export interface TaskEvidenceGroundingStats {
  readonly issuedSpans: number; readonly admittedMentions: number; readonly rejectedMentions: number;
  readonly admittedEqualityEdges: number; readonly admittedDifferenceEdges: number;
  readonly followupInvoked: boolean; readonly followupError?: string;
  readonly parseStatus: "ok" | "unparseable" | "skipped";
  readonly openPointerCalls?: number; readonly bridgeRecallCalls?: number; readonly regrounded?: boolean;
}
export interface GroundedTaskEvidenceRecall {
  readonly finalRecall: unknown;
  readonly accumulatedRecalls: readonly unknown[];
  readonly roundBreakdown: { readonly initialRecall: unknown; readonly pointerResponses: readonly unknown[]; readonly bridgeResponses: readonly unknown[] };
  readonly admittedObservations: readonly GroundedObservation[];
  readonly admittedExposures: readonly SourceExposureDescriptor[];
  readonly taskEvidence?: CallerTaskEvidenceRequest;
  readonly admission?: GroundingAdmission;
  readonly groundingStats: TaskEvidenceGroundingStats;
}
export interface GroundedTaskEvidenceRecallInput {
  readonly question: string; readonly questionDate?: string; readonly initialRecall: unknown; readonly chat: QaChatFn;
  readonly runFollowupRecall: (taskEvidence: CallerTaskEvidenceRequest, extras?: { readonly questionTimeIntervals?: readonly QuestionTimeIntervalArg[] }) => Promise<unknown>;
  readonly runBridgeRecall?: (args: { readonly query: string; readonly questionTimeIntervals?: readonly QuestionTimeIntervalArg[] }) => Promise<unknown>;
  readonly runOpenPointer?: (args: Record<string, unknown>) => Promise<unknown>;
  readonly maxObservationSteps?: number; readonly workspaceId?: string; readonly chunkedGrounding?: boolean;
}
interface AcquisitionState {
  readonly openedAdjacentRoots: Set<string>; readonly openedDirectoryLabels: Set<string>;
  readonly executedBridgeQueries: Set<string>; readonly pointerResponses: unknown[]; readonly bridgeResponses: unknown[];
}
interface RoundLimits {
  readonly maxAdj: number; readonly maxDir: number; readonly maxCut: number;
  readonly maxBridge: number; readonly autoShort: boolean; readonly postBridgeAutoShort: number;
}

export function shouldRunTaskEvidenceGrounding(input: {
  readonly qaChat?: QaChatFn; readonly runFollowupRecall?: GroundedTaskEvidenceRecallInput["runFollowupRecall"]; readonly initialRecall: unknown;
}): boolean {
  return input.qaChat !== undefined && input.runFollowupRecall !== undefined && recallOffersTaskEvidenceSurface(input.initialRecall);
}

export async function runGroundedTaskEvidenceRecall(input: GroundedTaskEvidenceRecallInput): Promise<GroundedTaskEvidenceRecall> {
  if (input.chunkedGrounding === true) {
    return runChunkedGroundedRecall(input, {
      emptyGrounding,
      extractQuestionTimeIntervals,
      runAcquisitionRound,
      finalizeGroundedRecall
    });
  }
  const workspaceId = input.workspaceId ?? publicWorkspaceId(input.initialRecall);
  const initialCatalogList = deduplicateHostSpanCatalogs(extractCatalogListFromResponse(input.initialRecall, workspaceId));
  const pass1Catalogs = indexGroundingCatalogs(initialCatalogList);
  if (pass1Catalogs.catalogs.length === 0 && publicDirectorySummary(input.initialRecall).length === 0) {
    return emptyGrounding(input.initialRecall, "skipped");
  }
  const proposal1 = await runGroundingPass(input, pass1Catalogs, [input.initialRecall]);
  if (proposal1 === undefined) return emptyGrounding(input.initialRecall, "unparseable");

  const state: AcquisitionState = {
    openedAdjacentRoots: new Set(), openedDirectoryLabels: new Set(),
    executedBridgeQueries: new Set([input.question.trim().toLowerCase()]), pointerResponses: [], bridgeResponses: []
  };
  let intervals: readonly QuestionTimeIntervalArg[] = extractQuestionTimeIntervals(proposal1.contract, pass1Catalogs.catalogs);
  await runAcquisitionRound(input, [input.initialRecall], proposal1, pass1Catalogs, intervals, state,
    { maxAdj: 5, maxDir: 3, maxCut: 2, maxBridge: 6, autoShort: true, postBridgeAutoShort: 4 });

  const combined1 = mergeNewCatalogs(initialCatalogList, [...state.pointerResponses, ...state.bridgeResponses], workspaceId);
  let activeCatalogs = pass1Catalogs, activeProposal = proposal1, regrounded = false;
  if (combined1.hasNew) {
    const catalogs2 = indexGroundingCatalogs(combined1.catalogs);
    const proposal2 = await runGroundingPass(input, catalogs2, [input.initialRecall, ...state.bridgeResponses]);
    if (proposal2 !== undefined) {
      activeCatalogs = catalogs2; activeProposal = mergeGroundingProposals(activeProposal, proposal2); regrounded = true;
      intervals = pickIntervals(proposal2.contract, intervals, catalogs2.catalogs);
      const round2Extras = await runAcquisitionRound(
        input, [input.initialRecall, ...state.pointerResponses, ...state.bridgeResponses], proposal2, catalogs2, intervals, state,
        { maxAdj: 4, maxDir: 2, maxCut: 0, maxBridge: 3, autoShort: true, postBridgeAutoShort: 2 }
      );
      if (round2Extras.length > 0) {
        const combined2 = mergeNewCatalogs(combined1.catalogs, round2Extras, workspaceId);
        if (combined2.hasNew) {
          const catalogs3 = indexGroundingCatalogs(combined2.catalogs);
          const proposal3 = await runGroundingPass(input, catalogs3, [input.initialRecall, ...state.bridgeResponses]);
          if (proposal3 !== undefined) {
            activeCatalogs = catalogs3; activeProposal = mergeGroundingProposals(activeProposal, proposal3);
            intervals = pickIntervals(proposal3.contract, intervals, catalogs3.catalogs);
          }
        }
      }
    }
  }
  return finalizeGroundedRecall(input, activeProposal, activeCatalogs, state, intervals, regrounded);
}

async function finalizeGroundedRecall(
  input: GroundedTaskEvidenceRecallInput, proposal: GroundingProposal, catalogs: GroundingCatalogs,
  state: AcquisitionState, intervals: readonly QuestionTimeIntervalArg[], regrounded: boolean, maxSourceBytes?: number
): Promise<GroundedTaskEvidenceRecall> {
  const accumulatedRecalls = [input.initialRecall, ...state.pointerResponses, ...state.bridgeResponses];
  const roundBreakdown = { initialRecall: input.initialRecall, pointerResponses: state.pointerResponses, bridgeResponses: state.bridgeResponses };
  const admission = admitGroundingProposal(proposal, catalogs, input.question, input.questionDate);
  const taskEvidence = buildCallerTaskEvidence(admission, input.maxObservationSteps ?? 4, maxSourceBytes === undefined ? undefined : { maxSourceBytes });
  const totalSpans = catalogs.catalogs.reduce((sum, cat) => sum + cat.spans.length, 0);
  const stats = groundingStats(totalSpans, admission, taskEvidence !== undefined, "ok", {
    openPointerCalls: state.pointerResponses.length, bridgeRecallCalls: state.bridgeResponses.length, regrounded
  });
  const admittedExposures = catalogs.catalogs.map((cat) => cat.exposure);
  if (taskEvidence === undefined) {
    return { finalRecall: input.initialRecall, accumulatedRecalls, roundBreakdown, admittedObservations: admission.observations, admittedExposures, admission, groundingStats: stats };
  }
  try {
    const finalRecall = await input.runFollowupRecall(taskEvidence, intervals.length > 0 ? { questionTimeIntervals: intervals } : undefined);
    return { finalRecall, accumulatedRecalls, roundBreakdown, admittedObservations: admission.observations, admittedExposures, taskEvidence, admission, groundingStats: stats };
  } catch (error) {
    return {
      finalRecall: input.initialRecall, accumulatedRecalls, roundBreakdown, admittedObservations: admission.observations, admittedExposures, taskEvidence, admission,
      groundingStats: { ...stats, followupInvoked: false, followupError: error instanceof Error ? error.message : String(error) }
    };
  }
}

function mergeGroundingProposals(prev: GroundingProposal, next: GroundingProposal): GroundingProposal {
  const mentionId = (m: Record<string, unknown>) =>
    typeof m.observation_id === "string" && m.observation_id.trim().length > 0 ? m.observation_id.trim() : undefined;
  const mentionKey = (m: Record<string, unknown>) =>
    `${String(m.span_id ?? "")}\0${String(m.item_id ?? m.binding_key ?? m.entity_binding ?? "")}\0${String(m.quote ?? m.verbatim_text ?? "")}`;
  const nextIds = new Set(next.mentions.flatMap((m) => { const id = mentionId(m); return id === undefined ? [] : [id]; }));
  const seenKeys = new Set(next.mentions.map(mentionKey));
  const keptPrev = prev.mentions.filter((m) => {
    const id = mentionId(m);
    if (id !== undefined && nextIds.has(id)) return false;
    const key = mentionKey(m);
    if (seenKeys.has(key)) return false;
    seenKeys.add(key);
    return true;
  });
  return { ...next, mentions: [...keptPrev, ...next.mentions] };
}

async function runGroundingPass(
  input: GroundedTaskEvidenceRecallInput, catalogs: GroundingCatalogs, directorySources: readonly unknown[]
): Promise<GroundingProposal | undefined> {
  return parseGroundingProposal(await input.chat(groundingSystemPrompt(), groundingUserPrompt({
    question: input.question, questionDate: input.questionDate,
    spanLines: issuedSpanPromptLines(catalogs.catalogs), directoryLines: mergeDirectorySummaries(directorySources)
  })));
}

async function runAcquisitionRound(
  input: GroundedTaskEvidenceRecallInput, sourceResponses: readonly unknown[], proposal: GroundingProposal,
  catalogs: GroundingCatalogs, intervals: readonly QuestionTimeIntervalArg[], state: AcquisitionState, limits: RoundLimits
): Promise<unknown[]> {
  const openReqs = buildOpenPointerRequests(sourceResponses, proposal, catalogs, state, limits);
  const openResps = await runBatch(openReqs, state.pointerResponses, input.runOpenPointer);
  const queries = collectBridgeQueries(proposal, state.executedBridgeQueries, limits.maxBridge);
  const bridgeResps = await runBatch(
    queries.map((query) => ({ query, ...(intervals.length > 0 ? { questionTimeIntervals: intervals } : {}) })),
    state.bridgeResponses, input.runBridgeRecall
  );
  const postResps = limits.postBridgeAutoShort > 0 && bridgeResps.length > 0
    ? await runBatch(buildPostBridgeShortRequests(bridgeResps, state.openedAdjacentRoots, limits.postBridgeAutoShort), state.pointerResponses, input.runOpenPointer)
    : [];
  const contResps: unknown[] = [];
  let frontier: unknown[] = [...postResps, ...openResps];
  for (let hop = 0; hop < (limits.autoShort ? 2 : 1) && frontier.length > 0; hop += 1) {
    const contReqs = buildContinuationShortRequests(frontier, state.openedAdjacentRoots, 4);
    if (contReqs.length === 0) break;
    frontier = await runBatch(contReqs, state.pointerResponses, input.runOpenPointer);
    contResps.push(...frontier);
  }
  return [...openResps, ...bridgeResps, ...postResps, ...contResps];
}

async function runBatch<TArg>(argsList: readonly TArg[], sink: unknown[], fn: ((arg: TArg) => Promise<unknown>) | undefined): Promise<unknown[]> {
  if (fn === undefined) return [];
  const added: unknown[] = [];
  for (const arg of argsList) {
    try { const resp = await fn(arg); sink.push(resp); added.push(resp); } catch { continue; }
  }
  return added;
}

function collectBridgeQueries(proposal: GroundingProposal, executedQueries: Set<string>, maxQueries: number): string[] {
  const out: string[] = [];
  const add = (raw: string | undefined): void => {
    if (out.length >= maxQueries) return;
    const query = raw?.trim();
    if (query === undefined || query.length === 0) return;
    const key = query.toLowerCase();
    if (executedQueries.has(key)) return;
    executedQueries.add(key);
    out.push(query);
  };
  for (const rawQuery of proposal.bridge_queries ?? []) add(rawQuery);
  const contract = asPublicRecord(proposal.contract);
  if (Array.isArray(contract?.bridge_hints)) {
    for (const item of contract.bridge_hints) {
      if (typeof item === "string") { add(item); continue; }
      const obj = asPublicRecord(item);
      if (obj === undefined) continue;
      const hint = asNonEmptyString(obj.query_hint);
      if (hint !== undefined) add(hint);
      else if (Array.isArray(obj.bridge_tokens)) add(obj.bridge_tokens.map(asNonEmptyString).filter((t): t is string => t !== undefined).join(" "));
    }
  }
  if (Array.isArray(contract?.premise_goals)) {
    for (const goal of contract.premise_goals) {
      const tokens = asPublicRecord(goal)?.focus_tokens;
      if (Array.isArray(tokens)) add(tokens.map(asNonEmptyString).filter((t): t is string => t !== undefined).join(" "));
    }
  }
  return out;
}

function buildOpenPointerRequests(
  sourceResponses: readonly unknown[], proposal: GroundingProposal, catalogs: GroundingCatalogs,
  state: AcquisitionState, limits: RoundLimits
): Record<string, unknown>[] {
  const requests: Record<string, unknown>[] = [];
  const primaryResp = sourceResponses[0];
  const primaryDeliveryId = asNonEmptyString(asPublicRecord(primaryResp)?.delivery_id);
  const sourceTargetByRoot = indexSourceTargets(sourceResponses);
  if (limits.maxCut > 0) {
    for (const [index, row] of collectResponseRows(primaryResp).entries()) {
      if (requests.length >= limits.maxCut) break;
      if (!rowHasSourceEvidencePin(row)) continue;
      const target = sourceTargetOf(row), span = asPublicRecord(target?.span);
      if (span?.content_complete !== false || typeof span.content_end !== "number" || !Number.isSafeInteger(span.content_end)) continue;
      const addr = buildOpenAddress(target, row, index, primaryDeliveryId);
      if (addr === undefined) continue;
      requests.push({ ...addr, start_offset: span.content_end, adjacent_turns: 2 });
      if (typeof target?.root_id === "string") state.openedAdjacentRoots.add(target.root_id);
    }
  }
  for (const label of (proposal.open_directory_labels ?? []).slice(0, limits.maxDir)) {
    if (!RECALL_LABEL_RE.test(label) || state.openedDirectoryLabels.has(label)) continue;
    const match = findDirectoryEntry(sourceResponses, label);
    const dirRoot = typeof match?.row.root_id === "string" ? match.row.root_id : undefined;
    if (dirRoot !== undefined && state.openedAdjacentRoots.has(dirRoot)) continue;
    state.openedDirectoryLabels.add(label);
    const strictTarget = match?.target === undefined ? undefined : toStrictSourceOpenTarget(match.target);
    if (match?.deliveryId !== undefined) requests.push({ delivery_id: match.deliveryId, label, adjacent_turns: 2 });
    else if (strictTarget !== undefined) requests.push({ source_target: strictTarget, adjacent_turns: 2 });
    else continue;
    if (dirRoot !== undefined) state.openedAdjacentRoots.add(dirRoot);
  }
  const seenAdjNums = new Set<number>();
  const mentionShortCatalogNums: number[] = [];
  for (const mention of proposal.mentions) {
    const match = /^C(\d+):/u.exec(String(mention.span_id ?? ""));
    if (match === null) continue;
    const srcIdx = Number(match[1]);
    if (!Number.isSafeInteger(srcIdx) || srcIdx < 1 || seenAdjNums.has(srcIdx)) continue;
    const catalog = catalogs.catalogs[srcIdx - 1];
    if (catalog === undefined || Buffer.byteLength(catalog.exposure.text, "utf8") >= 900) continue;
    seenAdjNums.add(srcIdx); mentionShortCatalogNums.push(srcIdx);
  }
  const orderedAdjNums = [...mentionShortCatalogNums];
  for (const srcIdx of proposal.expand_adjacent_sources ?? []) {
    if (!seenAdjNums.has(srcIdx)) { seenAdjNums.add(srcIdx); orderedAdjNums.push(srcIdx); }
  }
  let expandedCount = 0;
  for (const srcIdx of orderedAdjNums) {
    if (expandedCount >= limits.maxAdj) break;
    const catalog = catalogs.catalogs[srcIdx - 1];
    const req = catalog === undefined ? undefined : buildAdjacentOpenRequest(catalog, state.openedAdjacentRoots, sourceTargetByRoot);
    if (req !== undefined) { requests.push(req); expandedCount += 1; }
  }
  if (limits.autoShort && expandedCount < limits.maxAdj) {
    for (const catalog of catalogs.catalogs) {
      if (expandedCount >= limits.maxAdj) break;
      if (Buffer.byteLength(catalog.exposure.text, "utf8") >= 900) continue;
      const req = buildAdjacentOpenRequest(catalog, state.openedAdjacentRoots, sourceTargetByRoot);
      if (req !== undefined) { requests.push(req); expandedCount += 1; }
    }
  }
  return requests;
}

function shortAdjacentOpenRequest(row: Record<string, unknown>, openedAdjacentRoots: Set<string>): Record<string, unknown> | undefined {
  if (row.payload_available === false || !rowHasSourceEvidencePin(row)) return undefined;
  const text = publicRecallContentText(row);
  if (text.length === 0 || Buffer.byteLength(text, "utf8") >= 900) return undefined;
  const target = sourceTargetOf(row), strictTarget = target === undefined ? undefined : toStrictSourceOpenTarget(target);
  if (strictTarget === undefined) return undefined;
  const rootId = String(strictTarget.root_id);
  if (openedAdjacentRoots.has(rootId)) return undefined;
  openedAdjacentRoots.add(rootId);
  return { source_target: strictTarget, adjacent_turns: 2 };
}

function buildPostBridgeShortRequests(bridgeResponses: readonly unknown[], openedAdjacentRoots: Set<string>, limit: number): Record<string, unknown>[] {
  const rowLists = bridgeResponses.map((resp) => collectResponseRows(resp));
  const maxLen = rowLists.reduce((max, list) => Math.max(max, list.length), 0);
  const requests: Record<string, unknown>[] = [];
  for (let rowIdx = 0; rowIdx < maxLen && requests.length < limit; rowIdx += 1) {
    for (const rows of rowLists) {
      if (requests.length >= limit) break;
      const row = rows[rowIdx];
      if (row === undefined) continue;
      const req = shortAdjacentOpenRequest(row, openedAdjacentRoots);
      if (req !== undefined) requests.push(req);
    }
  }
  return requests;
}

function buildContinuationShortRequests(pointerResponses: readonly unknown[], openedAdjacentRoots: Set<string>, limit: number): Record<string, unknown>[] {
  const requests: Record<string, unknown>[] = [];
  for (const resp of pointerResponses) {
    if (requests.length >= limit) break;
    const rows = collectOpenPointerRows(resp);
    const centerText = rows[0] === undefined ? "" : publicRecallContentText(rows[0]);
    if (centerText.length === 0 || Buffer.byteLength(centerText, "utf8") >= 900) continue;
    const nextRow = rows.slice(1)
      .filter((row) => row.relation === "next_round_in_session" && typeof row.step === "number" && Number.isInteger(row.step) && row.step >= 1)
      .sort((a, b) => Number(b.step) - Number(a.step))[0];
    if (nextRow === undefined) continue;
    const req = shortAdjacentOpenRequest(nextRow, openedAdjacentRoots);
    if (req !== undefined) requests.push(req);
  }
  return requests;
}

function findDirectoryEntry(responses: readonly unknown[], label: string) {
  for (const resp of responses) {
    const deliveryId = asNonEmptyString(asPublicRecord(resp)?.delivery_id);
    for (const entry of collectDirectoryRows(resp)) {
      if (entry.label === label) return { row: entry, target: asPublicRecord(entry.source_target), deliveryId };
    }
  }
  return undefined;
}

function buildAdjacentOpenRequest(catalog: HostSpanCatalog, openedAdjacentRoots: Set<string>, sourceTargetByRoot: ReadonlyMap<string, Record<string, unknown>>): Record<string, unknown> | undefined {
  const rootId = catalog.exposure.root_id;
  if (openedAdjacentRoots.has(rootId)) return undefined;
  const sourceTarget = sourceTargetByRoot.get(rootId), slot = catalog.exposure.delivery_slot;
  const addr = sourceTarget !== undefined ? { source_target: sourceTarget } : slot !== undefined ? { delivery_id: slot.delivery_id, label: slot.label } : undefined;
  if (addr === undefined) return undefined;
  openedAdjacentRoots.add(rootId);
  return { ...addr, adjacent_turns: 2, ...(catalog.exposure.more_after === true ? { start_offset: catalog.exposure.end_byte } : {}) };
}

function buildOpenAddress(target: Record<string, unknown> | undefined, row: Record<string, unknown>, index: number, topDeliveryId: string | undefined): Record<string, unknown> | undefined {
  const strictTarget = target === undefined ? undefined : toStrictSourceOpenTarget(target);
  if (strictTarget !== undefined) return { source_target: strictTarget };
  const deliveryId = asNonEmptyString(row.delivery_id) ?? topDeliveryId, label = asNonEmptyString(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
  return deliveryId !== undefined && RECALL_LABEL_RE.test(label) ? { delivery_id: deliveryId, label } : undefined;
}

function indexSourceTargets(responses: readonly unknown[]): Map<string, Record<string, unknown>> {
  const byRoot = new Map<string, Record<string, unknown>>();
  const addTarget = (target: Record<string, unknown> | undefined) => {
    const strict = target === undefined ? undefined : toStrictSourceOpenTarget(target);
    if (strict !== undefined && typeof target?.root_id === "string" && !byRoot.has(target.root_id)) byRoot.set(target.root_id, strict);
  };
  for (const resp of responses) {
    for (const row of collectResponseRows(resp)) addTarget(sourceTargetOf(row));
    for (const dir of collectDirectoryRows(resp)) addTarget(asPublicRecord(dir.source_target));
  }
  return byRoot;
}

function toStrictSourceOpenTarget(target: Record<string, unknown>): Record<string, unknown> | undefined {
  const rootKind = asNonEmptyString(target.root_kind), rootId = asNonEmptyString(target.root_id);
  const sourceVersion = asNonEmptyString(target.source_version), contentDigest = asNonEmptyString(target.content_digest);
  if (rootKind === undefined || rootId === undefined || sourceVersion === undefined || contentDigest === undefined) return undefined;
  return {
    root_kind: rootKind, root_id: rootId, source_version: sourceVersion, content_digest: contentDigest,
    ...(target.evidence_object_id === null || typeof target.evidence_object_id === "string" ? { evidence_object_id: target.evidence_object_id } : {})
  };
}

function mergeNewCatalogs(baseCatalogs: readonly HostSpanCatalog[], responses: readonly unknown[], workspaceId: string | undefined) {
  const baseKeys = new Set(baseCatalogs.map(catalogSliceKey));
  const catalogs = deduplicateHostSpanCatalogs([...baseCatalogs, ...responses.flatMap((r) => extractCatalogListFromResponse(r, workspaceId))]);
  return { catalogs, hasNew: catalogs.some((cat) => !baseKeys.has(catalogSliceKey(cat))) };
}

function pickIntervals(contract: unknown, current: readonly QuestionTimeIntervalArg[], catalogs?: readonly HostSpanCatalog[]): readonly QuestionTimeIntervalArg[] {
  const next = extractQuestionTimeIntervals(contract, catalogs);
  return next.length > 0 ? next : current;
}

export function extractQuestionTimeIntervals(contract: unknown, catalogs?: readonly HostSpanCatalog[]): QuestionTimeIntervalArg[] {
  const c = asPublicRecord(contract);
  const rawWindows = Array.isArray(c?.time_windows) && c.time_windows.length > 0 ? c.time_windows : c?.time_window !== undefined && c.time_window !== null ? [c.time_window] : [];
  let minCatalogDayMs: number | undefined;
  if (catalogs !== undefined) {
    for (const cat of catalogs) {
      const dayMs = parseUtcCalendarDayMs(cat.exposure.recorded_at);
      if (dayMs !== undefined && (minCatalogDayMs === undefined || dayMs < minCatalogDayMs)) minCatalogDayMs = dayMs;
    }
  }
  const out: QuestionTimeIntervalArg[] = [];
  for (const item of rawWindows) {
    const window = asPublicRecord(item);
    if (window === undefined) continue;
    const rawStart = asNonEmptyString(window.start_iso), rawEnd = asNonEmptyString(window.end_iso) ?? rawStart;
    const startMatch = rawStart === undefined ? null : DATE_PREFIX_RE.exec(rawStart);
    const endMatch = rawEnd === undefined ? null : DATE_PREFIX_RE.exec(rawEnd);
    if (startMatch === null || endMatch === null) continue;
    const parsed = QuestionTimeIntervalSchema.safeParse({ start: startMatch[1], end: endMatch[1] });
    if (!parsed.success) continue;
    const endDayMs = parseUtcCalendarDayMs(parsed.data.end);
    if (minCatalogDayMs !== undefined && endDayMs !== undefined && minCatalogDayMs - endDayMs > PRE_CORPUS_WINDOW_GUARD_MS) continue;
    out.push(parsed.data);
  }
  return out;
}

function mergeDirectorySummaries(recalls: readonly unknown[], limit = 32): readonly string[] {
  const seen = new Set<string>(), merged: string[] = [];
  for (const recall of recalls) {
    for (const line of publicDirectorySummary(recall, limit)) {
      if (seen.has(line)) continue;
      seen.add(line); merged.push(line);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}

function emptyGrounding(initialRecall: unknown, parseStatus: TaskEvidenceGroundingStats["parseStatus"]): GroundedTaskEvidenceRecall {
  return {
    finalRecall: initialRecall, accumulatedRecalls: [initialRecall],
    roundBreakdown: { initialRecall, pointerResponses: [], bridgeResponses: [] }, admittedObservations: [], admittedExposures: [],
    groundingStats: groundingStats(0, { observations: [], equality_edges: [], difference_edges: [], rejectedMentions: 0 }, false, parseStatus)
  };
}

function groundingStats(
  issuedSpans: number,
  admission: { readonly observations: readonly unknown[]; readonly equality_edges: readonly unknown[]; readonly difference_edges: readonly unknown[]; readonly rejectedMentions: number },
  followupInvoked: boolean, parseStatus: TaskEvidenceGroundingStats["parseStatus"],
  extras?: { readonly openPointerCalls: number; readonly bridgeRecallCalls: number; readonly regrounded: boolean }
): TaskEvidenceGroundingStats {
  return {
    issuedSpans, admittedMentions: admission.observations.length, rejectedMentions: admission.rejectedMentions,
    admittedEqualityEdges: admission.equality_edges.length, admittedDifferenceEdges: admission.difference_edges.length,
    followupInvoked, parseStatus,
    ...(extras === undefined || extras.openPointerCalls === 0 ? {} : { openPointerCalls: extras.openPointerCalls }),
    ...(extras === undefined || extras.bridgeRecallCalls === 0 ? {} : { bridgeRecallCalls: extras.bridgeRecallCalls }),
    ...(extras === undefined || !extras.regrounded ? {} : { regrounded: true })
  };
}

function publicWorkspaceId(recall: unknown): string | undefined {
  const record = asPublicRecord(recall);
  return typeof record?.workspace_id === "string" && record.workspace_id.length > 0 ? record.workspace_id : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
