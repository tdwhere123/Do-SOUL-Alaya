import { QuestionTimeIntervalSchema, type CallerTaskEvidenceRequest, type HostSpanCatalog } from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import {
  asPublicRecord,
  collectDirectoryRows,
  collectResponseRows,
  recallOffersTaskEvidenceSurface,
  rowHasSourceEvidencePin,
  sourceTargetOf
} from "./qa-public-recall.js";
import { admitGroundingProposal, buildCallerTaskEvidence } from "./qa-task-evidence-admission.js";
import {
  catalogSliceKey,
  deduplicateHostSpanCatalogs,
  extractCatalogListFromResponse,
  groundingSystemPrompt,
  groundingUserPrompt,
  indexGroundingCatalogs,
  issuedSpanPromptLines,
  parseGroundingProposal,
  publicDirectorySummary,
  type GroundingCatalogs,
  type GroundingProposal
} from "./qa-task-evidence-catalog.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})(?:$|T)/u;

export interface QuestionTimeIntervalArg {
  readonly start: string;
  readonly end: string;
}

export interface TaskEvidenceGroundingStats {
  readonly issuedSpans: number;
  readonly admittedMentions: number;
  readonly rejectedMentions: number;
  readonly admittedEqualityEdges: number;
  readonly admittedDifferenceEdges: number;
  readonly followupInvoked: boolean;
  readonly followupError?: string;
  readonly parseStatus: "ok" | "unparseable" | "skipped";
  readonly openPointerCalls?: number;
  readonly bridgeRecallCalls?: number;
  readonly regrounded?: boolean;
}

export interface GroundedTaskEvidenceRecall {
  readonly finalRecall: unknown;
  readonly accumulatedRecalls: readonly unknown[];
  readonly taskEvidence?: CallerTaskEvidenceRequest;
  readonly groundingStats: TaskEvidenceGroundingStats;
}

export interface GroundedTaskEvidenceRecallInput {
  readonly question: string;
  readonly questionDate?: string;
  readonly initialRecall: unknown;
  readonly chat: QaChatFn;
  readonly runFollowupRecall: (
    taskEvidence: CallerTaskEvidenceRequest,
    extras?: { readonly questionTimeIntervals?: readonly QuestionTimeIntervalArg[] }
  ) => Promise<unknown>;
  readonly runBridgeRecall?: (args: {
    readonly query: string;
    readonly questionTimeIntervals?: readonly QuestionTimeIntervalArg[];
  }) => Promise<unknown>;
  readonly runOpenPointer?: (args: Record<string, unknown>) => Promise<unknown>;
  readonly maxObservationSteps?: number;
  readonly workspaceId?: string;
}

export function shouldRunTaskEvidenceGrounding(input: {
  readonly qaChat?: QaChatFn;
  readonly runFollowupRecall?: GroundedTaskEvidenceRecallInput["runFollowupRecall"];
  readonly initialRecall: unknown;
}): boolean {
  if (input.qaChat === undefined || input.runFollowupRecall === undefined) {
    return false;
  }
  return recallOffersTaskEvidenceSurface(input.initialRecall);
}

export async function runGroundedTaskEvidenceRecall(
  input: GroundedTaskEvidenceRecallInput
): Promise<GroundedTaskEvidenceRecall> {
  const workspaceId = input.workspaceId ?? publicWorkspaceId(input.initialRecall);
  const initialCatalogList = deduplicateHostSpanCatalogs(
    extractCatalogListFromResponse(input.initialRecall, workspaceId)
  );
  const pass1Catalogs = indexGroundingCatalogs(initialCatalogList);
  const initialDirectoryLines = publicDirectorySummary(input.initialRecall);
  if (pass1Catalogs.catalogs.length === 0 && initialDirectoryLines.length === 0) {
    return emptyGrounding(input.initialRecall, "skipped");
  }

  const proposal1 = parseGroundingProposal(await input.chat(
    groundingSystemPrompt(),
    groundingUserPrompt({
      question: input.question,
      questionDate: input.questionDate,
      spanLines: issuedSpanPromptLines(pass1Catalogs.catalogs),
      directoryLines: initialDirectoryLines
    })
  ));
  if (proposal1 === undefined) return emptyGrounding(input.initialRecall, "unparseable");

  let questionTimeIntervals = extractQuestionTimeIntervals(proposal1.contract);
  const acquired = await acquireBoundedEvidence(input, proposal1, pass1Catalogs, questionTimeIntervals);
  const accumulatedRecalls = [input.initialRecall, ...acquired.pointerResponses, ...acquired.bridgeResponses];

  const initialSliceKeys = new Set(initialCatalogList.map(catalogSliceKey));
  const extraCatalogs = acquired.extraResponses.flatMap((resp) => extractCatalogListFromResponse(resp, workspaceId));
  const combinedCatalogList = deduplicateHostSpanCatalogs([...initialCatalogList, ...extraCatalogs]);
  const hasNewCatalogs = combinedCatalogList.some((cat) => !initialSliceKeys.has(catalogSliceKey(cat)));

  let activeCatalogs: GroundingCatalogs = pass1Catalogs;
  let activeProposal: GroundingProposal = proposal1;
  let regrounded = false;
  if (hasNewCatalogs) {
    const combinedCatalogs = indexGroundingCatalogs(combinedCatalogList);
    const combinedDirLines = mergeDirectorySummaries([input.initialRecall, ...acquired.bridgeResponses]);
    const proposal2 = parseGroundingProposal(await input.chat(
      groundingSystemPrompt(),
      groundingUserPrompt({
        question: input.question,
        questionDate: input.questionDate,
        spanLines: issuedSpanPromptLines(combinedCatalogs.catalogs),
        directoryLines: combinedDirLines
      })
    ));
    if (proposal2 !== undefined) {
      activeCatalogs = combinedCatalogs;
      activeProposal = proposal2;
      regrounded = true;
      const updatedIntervals = extractQuestionTimeIntervals(proposal2.contract);
      if (updatedIntervals.length > 0) questionTimeIntervals = updatedIntervals;
    }
  }

  const admission = admitGroundingProposal(activeProposal, activeCatalogs, input.question, input.questionDate);
  const taskEvidence = buildCallerTaskEvidence(admission, input.maxObservationSteps ?? 4);
  const totalSpans = activeCatalogs.catalogs.reduce((sum, cat) => sum + cat.spans.length, 0);
  const stats = groundingStats(totalSpans, admission, taskEvidence !== undefined, "ok", {
    openPointerCalls: acquired.pointerResponses.length,
    bridgeRecallCalls: acquired.bridgeResponses.length,
    regrounded
  });
  if (taskEvidence === undefined) {
    return { finalRecall: input.initialRecall, accumulatedRecalls, groundingStats: stats };
  }
  try {
    const finalRecall = await input.runFollowupRecall(
      taskEvidence,
      questionTimeIntervals.length > 0 ? { questionTimeIntervals } : undefined
    );
    return { finalRecall, accumulatedRecalls, taskEvidence, groundingStats: stats };
  } catch (error) {
    return {
      finalRecall: input.initialRecall,
      accumulatedRecalls,
      taskEvidence,
      groundingStats: {
        ...stats,
        followupInvoked: false,
        followupError: error instanceof Error ? error.message : String(error)
      }
    };
  }
}

async function acquireBoundedEvidence(
  input: GroundedTaskEvidenceRecallInput,
  proposal: GroundingProposal,
  pass1Catalogs: GroundingCatalogs,
  questionTimeIntervals: readonly QuestionTimeIntervalArg[]
): Promise<{
  readonly pointerResponses: unknown[];
  readonly bridgeResponses: unknown[];
  readonly extraResponses: unknown[];
}> {
  const pointerResponses: unknown[] = [];
  const bridgeResponses: unknown[] = [];
  if (input.runOpenPointer !== undefined) {
    for (const args of buildOpenPointerRequests(input.initialRecall, proposal, pass1Catalogs)) {
      try {
        pointerResponses.push(await input.runOpenPointer(args));
      } catch {
        continue;
      }
    }
  }
  if (input.runBridgeRecall !== undefined) {
    for (const query of collectBridgeQueries(input.question, proposal)) {
      try {
        bridgeResponses.push(await input.runBridgeRecall({
          query,
          ...(questionTimeIntervals.length > 0 ? { questionTimeIntervals } : {})
        }));
      } catch {
        continue;
      }
    }
  }
  return {
    pointerResponses,
    bridgeResponses,
    extraResponses: [...pointerResponses, ...bridgeResponses]
  };
}

function collectBridgeQueries(question: string, proposal: GroundingProposal): string[] {
  const seen = new Set<string>([question.trim().toLowerCase()]);
  const out: string[] = [];
  const add = (raw: string | undefined): void => {
    if (out.length >= 5) return;
    const query = raw?.trim();
    if (query === undefined || query.length === 0) return;
    const key = query.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(query);
  };
  for (const rawQuery of proposal.bridge_queries ?? []) add(rawQuery);
  const contract = asPublicRecord(proposal.contract);
  if (Array.isArray(contract?.bridge_hints)) {
    for (const item of contract.bridge_hints) {
      if (typeof item === "string") {
        add(item);
        continue;
      }
      const obj = asPublicRecord(item);
      if (obj === undefined) continue;
      const hint = asNonEmptyString(obj.query_hint);
      if (hint !== undefined) add(hint);
      else if (Array.isArray(obj.bridge_tokens)) {
        const joined = obj.bridge_tokens.map(asNonEmptyString).filter((t): t is string => t !== undefined).join(" ");
        add(joined);
      }
    }
  }
  if (Array.isArray(contract?.premise_goals)) {
    for (const goal of contract.premise_goals) {
      const tokens = asPublicRecord(goal)?.focus_tokens;
      if (!Array.isArray(tokens)) continue;
      const joined = tokens.map(asNonEmptyString).filter((t): t is string => t !== undefined).join(" ");
      add(joined);
    }
  }
  return out;
}

function buildOpenPointerRequests(
  initialRecall: unknown,
  proposal: GroundingProposal,
  pass1Catalogs: GroundingCatalogs
): Record<string, unknown>[] {
  const requests: Record<string, unknown>[] = [];
  const topDeliveryId = asNonEmptyString(asPublicRecord(initialRecall)?.delivery_id);
  const rows = collectResponseRows(initialRecall);
  const directoryRows = collectDirectoryRows(initialRecall);
  const openedAdjacentRoots = new Set<string>();
  const sourceTargetByRoot = indexSourceTargets(rows, directoryRows);

  // 1. Automatically detect up to 2 cut-span continuations on top results.
  let cutContinuations = 0;
  for (const [index, row] of rows.entries()) {
    if (cutContinuations >= 2) break;
    if (!rowHasSourceEvidencePin(row)) continue;
    const target = sourceTargetOf(row);
    const span = asPublicRecord(target?.span);
    if (span?.content_complete !== false || typeof span.content_end !== "number" || !Number.isSafeInteger(span.content_end)) {
      continue;
    }
    const addr = buildOpenAddress(target, row, index, topDeliveryId);
    if (addr === undefined) continue;
    requests.push({ ...addr, start_offset: span.content_end, adjacent_turns: 2 });
    if (typeof target?.root_id === "string") openedAdjacentRoots.add(target.root_id);
    cutContinuations += 1;
  }

  // 2. Open up to 3 relevant directory/member_index labels.
  const openedLabels = new Set<string>();
  for (const label of (proposal.open_directory_labels ?? []).slice(0, 3)) {
    if (!RECALL_LABEL_RE.test(label) || openedLabels.has(label)) continue;
    openedLabels.add(label);
    const dirRow = directoryRows.find((entry) => entry.label === label);
    const dirTarget = asPublicRecord(dirRow?.source_target);
    if (topDeliveryId !== undefined) {
      requests.push({ delivery_id: topDeliveryId, label, adjacent_turns: 2 });
      if (typeof dirRow?.root_id === "string") openedAdjacentRoots.add(dirRow.root_id);
    } else if (dirTarget !== undefined) {
      const sourceTarget = toStrictSourceOpenTarget(dirTarget);
      if (sourceTarget !== undefined) {
        requests.push({ source_target: sourceTarget, adjacent_turns: 2 });
        if (typeof dirTarget.root_id === "string") openedAdjacentRoots.add(dirTarget.root_id);
      }
    }
  }

  // 3. Expand up to 3 1-based src=<catalogIdx> indices needing adjacent_turns or continuation.
  let expandedCount = 0;
  for (const srcIdx of proposal.expand_adjacent_sources ?? []) {
    if (expandedCount >= 3) break;
    const catalog = pass1Catalogs.catalogs[srcIdx - 1];
    if (catalog === undefined) continue;
    const req = buildAdjacentOpenRequest(catalog, openedAdjacentRoots, sourceTargetByRoot);
    if (req === undefined) continue;
    requests.push(req);
    expandedCount += 1;
  }

  // 4. Automatically expand short dialogue exposures (<900B) when fewer than 3 explicit expansions were requested.
  if ((proposal.expand_adjacent_sources?.length ?? 0) < 3 && expandedCount < 3) {
    for (const catalog of pass1Catalogs.catalogs) {
      if (expandedCount >= 3) break;
      if (Buffer.byteLength(catalog.exposure.text, "utf8") >= 900) continue;
      const req = buildAdjacentOpenRequest(catalog, openedAdjacentRoots, sourceTargetByRoot);
      if (req === undefined) continue;
      requests.push(req);
      expandedCount += 1;
    }
  }

  return requests;
}

function buildAdjacentOpenRequest(
  catalog: HostSpanCatalog,
  openedAdjacentRoots: Set<string>,
  sourceTargetByRoot: ReadonlyMap<string, Record<string, unknown>>
): Record<string, unknown> | undefined {
  const rootId = catalog.exposure.root_id;
  if (openedAdjacentRoots.has(rootId)) return undefined;
  const sourceTarget = sourceTargetByRoot.get(rootId);
  const slot = catalog.exposure.delivery_slot;
  const addr = sourceTarget !== undefined
    ? { source_target: sourceTarget }
    : slot !== undefined
      ? { delivery_id: slot.delivery_id, label: slot.label }
      : undefined;
  if (addr === undefined) return undefined;
  openedAdjacentRoots.add(rootId);
  return {
    ...addr,
    adjacent_turns: 2,
    ...(catalog.exposure.more_after === true ? { start_offset: catalog.exposure.end_byte } : {})
  };
}

function buildOpenAddress(
  target: Record<string, unknown> | undefined,
  row: Record<string, unknown>,
  index: number,
  topDeliveryId: string | undefined
): Record<string, unknown> | undefined {
  if (target !== undefined) {
    const strictTarget = toStrictSourceOpenTarget(target);
    if (strictTarget !== undefined) return { source_target: strictTarget };
  }
  const deliveryId = asNonEmptyString(row.delivery_id) ?? topDeliveryId;
  const label = asNonEmptyString(row.label) ?? `R${String(index + 1).padStart(2, "0")}`;
  if (deliveryId !== undefined && RECALL_LABEL_RE.test(label)) {
    return { delivery_id: deliveryId, label };
  }
  return undefined;
}

function indexSourceTargets(
  rows: readonly Record<string, unknown>[],
  directoryRows: readonly Record<string, unknown>[]
): Map<string, Record<string, unknown>> {
  const byRoot = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    const target = sourceTargetOf(row);
    const strictTarget = target === undefined ? undefined : toStrictSourceOpenTarget(target);
    if (strictTarget !== undefined && typeof target?.root_id === "string" && !byRoot.has(target.root_id)) {
      byRoot.set(target.root_id, strictTarget);
    }
  }
  for (const dir of directoryRows) {
    const target = asPublicRecord(dir.source_target);
    const strictTarget = target === undefined ? undefined : toStrictSourceOpenTarget(target);
    if (strictTarget !== undefined && typeof target?.root_id === "string" && !byRoot.has(target.root_id)) {
      byRoot.set(target.root_id, strictTarget);
    }
  }
  return byRoot;
}

function toStrictSourceOpenTarget(target: Record<string, unknown>): Record<string, unknown> | undefined {
  const rootKind = asNonEmptyString(target.root_kind);
  const rootId = asNonEmptyString(target.root_id);
  const sourceVersion = asNonEmptyString(target.source_version);
  const contentDigest = asNonEmptyString(target.content_digest);
  if (rootKind === undefined || rootId === undefined || sourceVersion === undefined || contentDigest === undefined) {
    return undefined;
  }
  return {
    root_kind: rootKind,
    root_id: rootId,
    source_version: sourceVersion,
    content_digest: contentDigest,
    ...(target.evidence_object_id === null || typeof target.evidence_object_id === "string"
      ? { evidence_object_id: target.evidence_object_id }
      : {})
  };
}

function extractQuestionTimeIntervals(contract: unknown): QuestionTimeIntervalArg[] {
  const record = asPublicRecord(contract);
  const window = asPublicRecord(record?.time_window);
  if (window === undefined) return [];
  const rawStart = asNonEmptyString(window.start_iso);
  const rawEnd = asNonEmptyString(window.end_iso) ?? rawStart;
  const startMatch = rawStart === undefined ? null : DATE_PREFIX_RE.exec(rawStart);
  const endMatch = rawEnd === undefined ? null : DATE_PREFIX_RE.exec(rawEnd);
  if (startMatch === null || endMatch === null) return [];
  const parsed = QuestionTimeIntervalSchema.safeParse({ start: startMatch[1], end: endMatch[1] });
  return parsed.success ? [parsed.data] : [];
}

function mergeDirectorySummaries(recalls: readonly unknown[], limit = 32): readonly string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const recall of recalls) {
    for (const line of publicDirectorySummary(recall, limit)) {
      if (seen.has(line)) continue;
      seen.add(line);
      merged.push(line);
      if (merged.length >= limit) return merged;
    }
  }
  return merged;
}

function emptyGrounding(
  initialRecall: unknown,
  parseStatus: TaskEvidenceGroundingStats["parseStatus"]
): GroundedTaskEvidenceRecall {
  return {
    finalRecall: initialRecall,
    accumulatedRecalls: [initialRecall],
    groundingStats: groundingStats(0, {
      contract: undefined,
      observations: [],
      equality_edges: [],
      difference_edges: [],
      rejectedMentions: 0
    }, false, parseStatus)
  };
}

function groundingStats(
  issuedSpans: number,
  admission: {
    readonly observations: readonly unknown[];
    readonly equality_edges: readonly unknown[];
    readonly difference_edges: readonly unknown[];
    readonly rejectedMentions: number;
    readonly contract?: unknown;
  },
  followupInvoked: boolean,
  parseStatus: TaskEvidenceGroundingStats["parseStatus"],
  extras?: {
    readonly openPointerCalls: number;
    readonly bridgeRecallCalls: number;
    readonly regrounded: boolean;
  }
): TaskEvidenceGroundingStats {
  return {
    issuedSpans,
    admittedMentions: admission.observations.length,
    rejectedMentions: admission.rejectedMentions,
    admittedEqualityEdges: admission.equality_edges.length,
    admittedDifferenceEdges: admission.difference_edges.length,
    followupInvoked,
    parseStatus,
    ...(extras === undefined || extras.openPointerCalls === 0 ? {} : { openPointerCalls: extras.openPointerCalls }),
    ...(extras === undefined || extras.bridgeRecallCalls === 0 ? {} : { bridgeRecallCalls: extras.bridgeRecallCalls }),
    ...(extras === undefined || !extras.regrounded ? {} : { regrounded: true })
  };
}

function publicWorkspaceId(recall: unknown): string | undefined {
  const record = asPublicRecord(recall);
  if (typeof record?.workspace_id === "string" && record.workspace_id.length > 0) {
    return record.workspace_id;
  }
  return undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
