import {
  CallerQueryCoordinatesSchema, CallerTaskEvidenceRequestSchema,
  type CallerQueryCoordinates, type CallerTaskEvidenceRequest,
  type ObservationIdentitySort, type PremiseGoal, type RealizationState, type TaskObjective
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { convergeQaCandidates } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { buildPostMergePinnedExcerpts, compactPostMapDistilledPassages, mergeTopAnchorsWithMapHits, resolveCandidateOrigin } from "./qa-navigator-pack.js";
import {
  acquirePublicQaPassages, collectZeroPrefixCoveredRootIds, planAdjacentFrontierContinuations,
  planDeterministicOpenPointers, recordOpenedPointerSlot, type OpenedSlotCoverage, type PublicQaAcquisitionStats
} from "./qa-public-acquisition.js";
import { asPublicRecord, collectDirectoryRows, collectOpenPointerRows, collectPublicRecallRows, publicRecallContentText } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday, packDeliveredPassagesForReader } from "./qa-session-passage-pack.js";
import { collectCandidateSpanMenu, collectUnopenedDirectoryMenu, surfaceTokenSet, type UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";
import { buildTaskEvidenceProposals, MAX_TASK_EVIDENCE_OBSERVATION_STEPS, mergeObservationProposals, parseJsonLenient } from "./qa-task-evidence-proposals.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_BRIDGE_QUERIES = 6;
const MAX_DIRECTORY_LABELS = 4;
const MAX_FOLLOWUP_QUERIES = 2;
const MAX_OPEN_POINTER_TOTAL = 32;
const PRE_GROUNDING_RESERVED_OPENS = 4;
const PREFER_ZERO_START_UNDER_BYTES = 18_432;
const CORPUS_DATE_SLACK_MS = 14 * 86_400_000;
const DEFAULT_REALIZATION_STATES: readonly RealizationState[] = ["realized_current", "realized_historical"];
const HYPOTHETICAL_REALIZATION_STATES: readonly RealizationState[] = ["realized_current", "realized_historical", "planned_or_hypothetical"];
const COORDINATE_PLANNER_SYSTEM = [
  "Plan bounded public memory navigation for Question given Current date, Initial snippets, and Directory lines.",
  "Return ONE JSON object only with this exact schema:",
  '{"question_time_intervals":[],"evidence_conditions":[{"statement":string,"speaker":"user"|"assistant","anchors":[string]}],"bridge_queries":[string],"directory_labels":[string],"objective_kind":"open_qa"|"exact_count"|"enumerate"|"latest","identity_sort":"entity"|"event_instance"|"weekday_slot"|"activity_slot","subject_requirement":"attributed_match"|"any","include_hypothetical":boolean,"premise_mode":"none"|"endpoint_delta"|"same_referent_join","premise_descriptions":[string]}',
  "1. question_time_intervals: DEFAULT TO []. Emit [{\"start\":\"YYYY-MM-DD\",\"end\":\"YYYY-MM-DD\"}] ONLY when Question restricts a recent relative window anchored to Current date (widen +-3 days); NEVER for open-ended When/Where/How-many or historical years.",
  "2. bridge_queries (2..6 diverse <=8-word queries): Do NOT echo distractors or channels already covered in Initial snippets; probe complementary hypotheses, the queried person's own status/family/life when snippets show another speaker, and concrete venues/items/substitutes.",
  "3. directory_labels (0..4 labels like R25): Select Directory labels not yet in pool, or Initial snippet labels needing adjacent turns.",
  "4. evidence_conditions (0..2 items): Expected atomic statement(s) with speaker ('user' or 'assistant') and 1..4 exact anchor words.",
  "5. subject_requirement: 'attributed_match' whenever Question asks about a specific person/speaker/user/possessor; 'any' only when ranging over all people.",
  "6. include_hypothetical: true ONLY when Question asks about preferences, ideals, plans, goals, wishes, recommendations, or future intentions.",
  "7. premise_mode & premise_descriptions: 'endpoint_delta' for time elapsed between two events [earlier, later]; 'same_referent_join' for one entity satisfying two joint predicates [pred1, pred2]; else 'none' with []."
].join("\n");

export interface NavigationPlan {
  readonly status: "ok" | "fallback"; readonly queryCoordinates?: CallerQueryCoordinates;
  readonly bridgeQueries: readonly string[]; readonly directoryLabels: readonly string[];
  readonly objective: TaskObjective; readonly identitySort?: ObservationIdentitySort;
  readonly subjectRequirement: "any" | "attributed_match";
  readonly allowedRealizationStates: readonly RealizationState[];
  readonly premiseGoals?: readonly PremiseGoal[];
  readonly premiseDescriptions?: readonly string[];
}
export interface PublicQaNavigationStats extends PublicQaAcquisitionStats {
  readonly plannerStatus: "ok" | "fallback"; readonly bridgeRecallCalls: number;
  readonly issuedSpansOffered: number; readonly admittedProposalsSent: number;
  readonly proposalStatus: "ok" | "empty" | "fallback";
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

/** Keeps valid `evidence_conditions` on follow-up/bridge queries: preserves `derived` (even with `anchors: []`), drops non-derived empty-anchor conditions. */
export function adaptCoordinatesForQuery(
  coords: CallerQueryCoordinates | undefined, queryText: string
): CallerQueryCoordinates | undefined {
  if (coords === undefined || coords.evidence_conditions === undefined || coords.evidence_conditions.length === 0) return coords;
  const filtered = coords.evidence_conditions.map((cond) => ({
    ...cond,
    anchors: cond.anchors.filter((anchor) => queryText.includes(anchor))
  }));
  const kept = coords.evidence_relation === "derived" ? filtered : filtered.filter((cond) => cond.anchors.length > 0);
  if (kept.length === 0) {
    return coords.question_time === undefined ? undefined : { question_time: coords.question_time };
  }
  return { ...coords, evidence_conditions: kept };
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

function formatPlannerInput(question: string, questionDate: string, initialRecall: unknown): string {
  const formattedDate = formatIsoWithUtcWeekday(questionDate) ?? questionDate;
  const snippetLines = collectPublicRecallRows(initialRecall).slice(0, 14).map((row, idx) => {
    const label = typeof row.label === "string" ? row.label : `R${String(idx + 1).padStart(2, "0")}`;
    const st = asPublicRecord(row.source_time);
    const date = st?.kind === "known" && typeof st.at === "string" ? st.at.slice(0, 10) : "";
    return `[${label}${date ? ` | date=${date}` : ""}] ${publicRecallContentText(row).replace(/\s+/gu, " ").trim().slice(0, 280)}`;
  });
  const dirLines = collectDirectoryRows(initialRecall)
    .filter((entry) => entry.in_pool !== true && typeof entry.label === "string" && typeof entry.line === "string")
    .slice(0, 28)
    .map((entry) => `[${String(entry.label)}${typeof entry.date === "string" ? ` | date=${entry.date.slice(0, 10)}` : ""}] ${String(entry.line).slice(0, 200)}`);
  return [
    `Current date: ${formattedDate}`, `Question: ${question}`,
    `Initial snippets:\n${snippetLines.length > 0 ? snippetLines.join("\n") : "(none)"}`,
    `Directory lines:\n${dirLines.length > 0 ? dirLines.join("\n") : "(none)"}`
  ].join("\n\n");
}

function collectObservedCorpusDayBounds(initialRecall: unknown): { readonly minMs: number; readonly maxMs: number } | undefined {
  const dayMs: number[] = [];
  const pushDay = (iso: unknown): void => {
    const day = typeof iso === "string" ? iso.slice(0, 10) : "";
    if (!ISO_DATE_RE.test(day)) return;
    const ms = Date.parse(`${day}T00:00:00.000Z`);
    if (Number.isFinite(ms)) dayMs.push(ms);
  };
  for (const row of collectPublicRecallRows(initialRecall)) pushDay(asPublicRecord(row.source_time)?.at);
  for (const entry of collectDirectoryRows(initialRecall)) pushDay(entry.date);
  return dayMs.length === 0 ? undefined : { minMs: Math.min(...dayMs) - CORPUS_DATE_SLACK_MS, maxMs: Math.max(...dayMs) + CORPUS_DATE_SLACK_MS };
}

function fallbackNavigationPlan(): NavigationPlan {
  return {
    status: "fallback", bridgeQueries: [], directoryLabels: [], objective: { kind: "open_qa" },
    subjectRequirement: "any", allowedRealizationStates: DEFAULT_REALIZATION_STATES
  };
}

function parseNavigationPlan(
  raw: string, question: string, validLabels: ReadonlySet<string>,
  corpusBounds: { readonly minMs: number; readonly maxMs: number } | undefined
): NavigationPlan {
  const rec = parseJsonLenient(raw);
  if (rec === undefined) return fallbackNavigationPlan();
  const intervals = (Array.isArray(rec.question_time_intervals) ? rec.question_time_intervals : [])
    .map(asPublicRecord)
    .filter((iv): iv is Record<string, unknown> => {
      if (iv === undefined || typeof iv.start !== "string" || typeof iv.end !== "string") return false;
      if (!ISO_DATE_RE.test(iv.start) || !ISO_DATE_RE.test(iv.end) || iv.start > iv.end) return false;
      if (corpusBounds === undefined) return true;
      const sMs = Date.parse(`${iv.start}T00:00:00.000Z`), eMs = Date.parse(`${iv.end}T00:00:00.000Z`);
      return eMs >= corpusBounds.minMs && sMs <= corpusBounds.maxMs;
    })
    .slice(0, 4).map((iv) => ({ start: String(iv.start), end: String(iv.end) }));
  const validConditions = (Array.isArray(rec.evidence_conditions) ? rec.evidence_conditions : [])
    .flatMap((rawCond) => {
      const cond = asPublicRecord(rawCond);
      if (cond === undefined) return [];
      const anchors = (Array.isArray(cond.anchors) ? cond.anchors : [])
        .filter((a): a is string => typeof a === "string" && a.length > 0 && question.includes(a)).slice(0, 8);
      const parsedCond = CallerQueryCoordinatesSchema.safeParse({ evidence_conditions: [{ ...cond, anchors }], evidence_relation: "derived" });
      return parsedCond.success ? [parsedCond.data.evidence_conditions![0]!] : [];
    }).slice(0, 2);
  const coordCandidate = CallerQueryCoordinatesSchema.safeParse({
    ...(intervals.length > 0 ? { question_time: { intervals } } : {}),
    ...(validConditions.length > 0 ? { evidence_conditions: validConditions, evidence_relation: "derived" as const } : {})
  });
  const seenQ = new Set<string>([question.trim().toLowerCase()]);
  const bridgeQueries: string[] = [];
  for (const item of Array.isArray(rec.bridge_queries) ? rec.bridge_queries : []) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, 160);
    if (cleaned.length < 2 || seenQ.has(cleaned.toLowerCase())) continue;
    seenQ.add(cleaned.toLowerCase()); bridgeQueries.push(cleaned);
    if (bridgeQueries.length >= MAX_BRIDGE_QUERIES) break;
  }
  const directoryLabels = (Array.isArray(rec.directory_labels) ? rec.directory_labels : [])
    .filter((l): l is string => typeof l === "string" && RECALL_LABEL_RE.test(l) && validLabels.has(l))
    .slice(0, MAX_DIRECTORY_LABELS);
  const objRaw = rec.objective_kind;
  const objective: TaskObjective = objRaw === "exact_count" || objRaw === "enumerate" || objRaw === "latest" ? { kind: objRaw } : { kind: "open_qa" };
  const sortRaw = rec.identity_sort;
  const identitySort: ObservationIdentitySort | undefined = sortRaw === "event_instance" ? { kind: "event_instance" }
    : sortRaw === "weekday_slot" ? { kind: "recurrence_slot", projection: "weekday" }
      : sortRaw === "activity_slot" ? { kind: "recurrence_slot", projection: "activity_slot" }
        : sortRaw === "entity" ? { kind: "entity" } : undefined;
  const subjectRequirement = rec.subject_requirement === "attributed_match" ? "attributed_match" : "any";
  const allowedRealizationStates = rec.include_hypothetical === true ? HYPOTHETICAL_REALIZATION_STATES : DEFAULT_REALIZATION_STATES;
  const premiseMode = rec.premise_mode;
  const rawDescs = Array.isArray(rec.premise_descriptions)
    ? rec.premise_descriptions.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim().slice(0, 200)).slice(0, 2)
    : [];
  const hasDistinctPreds = rawDescs.length === 2 && rawDescs[0]!.toLowerCase() !== rawDescs[1]!.toLowerCase();
  const premiseGoals: PremiseGoal[] | undefined = !hasDistinctPreds ? undefined
    : premiseMode === "endpoint_delta"
      ? [{ goal_id: "g1", endpoint_order: 0, predicate: rawDescs[0]! }, { goal_id: "g2", endpoint_order: 1, predicate: rawDescs[1]! }]
      : premiseMode === "same_referent_join"
        ? [{ goal_id: "g1", join_vars: ["referent"], predicate: rawDescs[0]! }, { goal_id: "g2", join_vars: ["referent"], predicate: rawDescs[1]! }]
        : undefined;
  const premiseDescriptions = premiseGoals === undefined ? undefined : rawDescs;
  return {
    status: "ok",
    ...(coordCandidate.success && Object.keys(coordCandidate.data).length > 0 ? { queryCoordinates: coordCandidate.data } : {}),
    bridgeQueries, directoryLabels, objective, subjectRequirement, allowedRealizationStates,
    ...(identitySort === undefined ? {} : { identitySort }),
    ...(premiseGoals === undefined ? {} : { premiseGoals }),
    ...(premiseDescriptions === undefined ? {} : { premiseDescriptions })
  };
}

/** Plans public coordinates, multi-hop bridge queries, and TaskContract in 1 bounded LLM call. */
export async function planPublicRecallNavigation(
  input: Readonly<{ question: string; questionDate: string; initialRecall: unknown; chat: QaChatFn }>
): Promise<NavigationPlan> {
  const validLabels = new Set<string>([
    ...collectDirectoryRows(input.initialRecall).filter((r) => r.in_pool !== true && typeof r.label === "string").map((r) => String(r.label)),
    ...collectPublicRecallRows(input.initialRecall).map((r, i) => typeof r.label === "string" ? r.label : `R${String(i + 1).padStart(2, "0")}`)
  ]);
  const corpusBounds = collectObservedCorpusDayBounds(input.initialRecall);
  try {
    return parseNavigationPlan(await input.chat(COORDINATE_PLANNER_SYSTEM, formatPlannerInput(input.question, input.questionDate, input.initialRecall)), input.question, validLabels, corpusBounds);
  } catch { return fallbackNavigationPlan(); }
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
  question: string; initialRecall: unknown; directoryLabels: readonly string[];
  bridgeQueries: readonly string[]; bridgeResponses: readonly unknown[]; openFullPointer: (args: Record<string, unknown>) => Promise<unknown>;
}>): Promise<HybridPointerAcquisitionState> {
  const initialAcq = await acquirePublicQaPassages({
    question: input.question, initialRecall: input.initialRecall,
    preferredDirectoryLabels: input.directoryLabels, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
    maxOpenPointerCalls: 9, runOpenPointer: input.openFullPointer
  });
  const state: HybridPointerAcquisitionState = {
    pointerResponses: [], initialShortTurnIndices: [],
    stats: { openPointerAttempts: 0, openPointerCalls: 0, openPointerFailures: 0, incompleteContinuations: 0, directoryOpens: 0, shortTurnExpansions: 0 },
    openedSlotKeys: new Set<string>(), openedSlotRootIds: new Map<string, string>(), openedSlotCoverage: new Map<string, OpenedSlotCoverage>()
  };
  mergeAcquisitionState(state, initialAcq);
  for (const [idx, br] of input.bridgeResponses.entries()) {
    const rem = MAX_OPEN_POINTER_TOTAL - 10 - state.stats.openPointerAttempts;
    if (rem <= 0) break;
    mergeAcquisitionState(state, await acquirePublicQaPassages({
      question: `${input.question} ${input.bridgeQueries[idx] ?? ""}`, initialRecall: br, preferZeroStartUnderBytes: PREFER_ZERO_START_UNDER_BYTES,
      maxOpenPointerCalls: Math.min(2, rem), maxDirectoryOpens: 1, shortTurnFirst: true, runOpenPointer: input.openFullPointer
    }));
  }
  return state;
}

async function tryOpenTrackedPointer(
  pointerAcq: HybridPointerAcquisitionState, args: Record<string, unknown>,
  kind: "continue_incomplete" | "open_directory" | "expand_short_turn",
  openFullPointer: (args: Record<string, unknown>) => Promise<unknown>, dest: unknown[] = pointerAcq.pointerResponses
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
  } catch { pointerAcq.stats.openPointerFailures += 1; return undefined; }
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
    const resp = await tryOpenTrackedPointer(pointerAcq, { delivery_id: entry.deliveryId, label: entry.label, byte_budget: 24_576, adjacent_turns: 2 }, "open_directory", openFullPointer, prepended);
    if (resp === undefined) continue;
    const rootId = pointerAcq.openedSlotRootIds.get(`${entry.deliveryId}:${entry.label}`) ??
      asPublicRecord(asPublicRecord(resp)?.target)?.root_id ?? asPublicRecord(collectOpenPointerRows(resp)[0]?.target)?.root_id;
    if (typeof rootId === "string" && rootId.length > 0) rootIds.add(rootId);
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

async function openFollowupPointers(
  pointerAcq: HybridPointerAcquisitionState, followupRecalls: readonly Readonly<{ query: string; response: unknown }>[],
  openFullPointer: (args: Record<string, unknown>) => Promise<unknown>
): Promise<unknown[]> {
  const seenFollowupKeys = new Set<string>(), openedResponses: unknown[] = [];
  const followupQueues = followupRecalls.map((fq) => planDeterministicOpenPointers(fq.response, fq.query, MAX_OPEN_POINTER_TOTAL, [], PREFER_ZERO_START_UNDER_BYTES));
  const cursors = followupQueues.map(() => 0);
  for (let used = 0, progressed = true; used < MAX_FOLLOWUP_QUERIES && progressed;) {
    progressed = false;
    for (let qi = 0; qi < followupQueues.length && used < MAX_FOLLOWUP_QUERIES && pointerAcq.stats.openPointerAttempts < MAX_OPEN_POINTER_TOTAL; qi += 1) {
      const queue = followupQueues[qi]!;
      while (cursors[qi]! < queue.length) {
        const step = queue[cursors[qi]!]!; cursors[qi] = cursors[qi]! + 1;
        const d = typeof step.args.delivery_id === "string" ? step.args.delivery_id : "";
        const l = typeof step.args.label === "string" ? step.args.label : "";
        const slotKey = d.length > 0 && l.length > 0 ? `${d}:${l}` : "";
        if (slotKey.length > 0 && (typeof step.args.start_offset === "number" ? step.args.start_offset : 0) === 0 &&
          (pointerAcq.openedSlotKeys.has(slotKey) || pointerAcq.openedSlotCoverage.get(slotKey)?.completeFromZero === true)) continue;
        const callKey = `${d}\0${l}\0${String(step.args.start_offset ?? "")}`;
        if (seenFollowupKeys.has(callKey)) continue;
        seenFollowupKeys.add(callKey);
        const resp = await tryOpenTrackedPointer(pointerAcq, step.args, step.kind, openFullPointer);
        if (resp !== undefined) openedResponses.push(resp);
        used += 1; progressed = true; break;
      }
    }
  }
  return openedResponses;
}

function fillDirectoryRefs(
  chosen: readonly string[], menuEntries: readonly UnopenedDirectoryMenuEntry[], focus: ReadonlySet<string>, maxFill = 3, initialDeliveryId?: string
): readonly string[] {
  const byRef = new Set(menuEntries.map((d) => d.ref));
  const resolvedChosen: string[] = [];
  const seen = new Set<string>();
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

function collectAdmittedObjectKeys(request: CallerTaskEvidenceRequest, openedSlotRootIds: ReadonlyMap<string, string>): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const prop of request.observation_proposals ?? []) {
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

/** Executes bounded public navigation with open-before-ground ordering, full TaskContract, and server-bound proposals. */
export async function runPublicQaNavigation(input: RunPublicQaNavigationInput): Promise<PublicQaNavigationResult> {
  const initialRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 24, { includeIssuedSpans: true }));
  const plan = await planPublicRecallNavigation({ question: input.question, questionDate: input.questionDate, initialRecall, chat: input.chat });
  const queryCoordinates = plan.queryCoordinates;
  const bridgeQueries = plan.bridgeQueries.length > 0 ? plan.bridgeQueries : queryCoordinates !== undefined ? [input.question] : [];
  const bridgeResponses: unknown[] = [];
  for (const bq of bridgeQueries) {
    const coords = adaptCoordinatesForQuery(queryCoordinates, bq);
    bridgeResponses.push(await input.runRecall(buildPublicRecallArgs(bq, input.isoClock, 24, { includeIssuedSpans: true, ...(coords === undefined ? {} : { queryCoordinates: coords }) })));
  }
  const openFullPointer = async (args: Record<string, unknown>) => input.runOpenPointer({ ...args, response_view: "full", include_issued_spans: true });
  const pointerAcq = await acquireHybridPointers({ question: input.question, initialRecall, directoryLabels: plan.directoryLabels, bridgeQueries, bridgeResponses, openFullPointer });
  const focusTokens = surfaceTokenSet([input.question, ...bridgeQueries].join(" "));

  // Open-Before-Ground: resolve high-overlap directory clues & 2-hop/3-hop frontier BEFORE Call-2 grounding (reserving 4 calls for post-Call-2).
  const preBudget = MAX_OPEN_POINTER_TOTAL - PRE_GROUNDING_RESERVED_OPENS;
  const initialDeliveryId = typeof asPublicRecord(initialRecall)?.delivery_id === "string" ? String(asPublicRecord(initialRecall)!.delivery_id) : undefined;
  const preDirMenu = collectUnopenedDirectoryMenu([...bridgeResponses, initialRecall], new Set([...pointerAcq.openedSlotKeys, ...pointerAcq.openedSlotRootIds.keys()]));
  const preDirRefs = fillDirectoryRefs(plan.directoryLabels, preDirMenu, focusTokens, 4, initialDeliveryId);
  const preOpenedDirs = await openDirectoryRefsList(pointerAcq, preDirRefs, preDirMenu, 4, preBudget, openFullPointer);
  await expandTwoAndThreeHopFrontier(pointerAcq, preBudget, preOpenedDirs.responses.length, openFullPointer);

  const menu = collectCandidateSpanMenu([initialRecall, ...bridgeResponses], pointerAcq.pointerResponses, focusTokens);
  const dirMenu = collectUnopenedDirectoryMenu([...bridgeResponses, initialRecall], new Set([...pointerAcq.openedSlotKeys, ...pointerAcq.openedSlotRootIds.keys()]));
  const proposalContractOpts = {
    objective: plan.objective, subjectRequirement: plan.subjectRequirement, allowedRealizationStates: plan.allowedRealizationStates,
    ...(plan.identitySort === undefined ? {} : { identitySort: plan.identitySort }),
    ...(plan.premiseGoals === undefined ? {} : { premiseGoals: plan.premiseGoals }),
    ...(plan.premiseDescriptions === undefined ? {} : { premiseDescriptions: plan.premiseDescriptions })
  };
  const proposed = await buildTaskEvidenceProposals({
    question: input.question, questionDate: input.questionDate, ...proposalContractOpts,
    priorQueries: [input.question, ...bridgeQueries], menu, dirMenu, chat: input.chat
  });

  const followupRecalls: Array<{ readonly query: string; readonly response: unknown }> = [];
  for (const fq of proposed.followupQueries) {
    const coords = adaptCoordinatesForQuery(queryCoordinates, fq);
    const resp = await input.runRecall(buildPublicRecallArgs(fq, input.isoClock, 24, { includeIssuedSpans: true, ...(coords === undefined ? {} : { queryCoordinates: coords }) }));
    bridgeResponses.push(resp); followupRecalls.push({ query: fq, response: resp });
  }
  const postOpenedDirs = await openDirectoryRefsList(pointerAcq, proposed.directoryRefs, dirMenu, 3, MAX_OPEN_POINTER_TOTAL, openFullPointer);
  const followupPtrResponses = await openFollowupPointers(pointerAcq, followupRecalls, openFullPointer);
  let effectiveTaskEvidence = proposed.request;
  let offeredSpanCount = menu.length;
  if (followupRecalls.length > 0 || postOpenedDirs.responses.length > 0 || followupPtrResponses.length > 0) {
    const priorSpanIds = new Set(menu.map((m) => m.spanId));
    const newMenu = collectCandidateSpanMenu(followupRecalls.map((f) => f.response), [...postOpenedDirs.responses, ...followupPtrResponses], focusTokens)
      .filter((m) => !priorSpanIds.has(m.spanId))
      .map((m, idx) => ({ ...m, ref: `C${String(idx + 1).padStart(2, "0")}` }));
    if (newMenu.length > 0) {
      offeredSpanCount += newMenu.length;
      const incremental = await buildTaskEvidenceProposals({
        question: input.question, questionDate: input.questionDate, ...proposalContractOpts,
        priorQueries: [input.question, ...bridgeQueries, ...proposed.followupQueries], menu: newMenu, dirMenu: [], chat: input.chat
      });
      const merged = mergeObservationProposals(proposed.request.observation_proposals ?? [], incremental.request.observation_proposals ?? []);
      if (merged.length > 0) {
        effectiveTaskEvidence = CallerTaskEvidenceRequestSchema.parse({ ...proposed.request, observation_proposals: merged });
      }
    }
  }

  const finalCoords = adaptCoordinatesForQuery(queryCoordinates, input.question);
  const finalRecallOpts = { responseView: "passage" as const, ...(finalCoords === undefined ? {} : { queryCoordinates: finalCoords }) };
  let finalRecall: unknown;
  try {
    finalRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...finalRecallOpts, taskEvidence: effectiveTaskEvidence }));
  } catch {
    effectiveTaskEvidence = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: proposed.request.contract });
    finalRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...finalRecallOpts, taskEvidence: effectiveTaskEvidence }));
  }
  const admittedRootIds = new Set([...collectAdmittedObjectKeys(effectiveTaskEvidence, pointerAcq.openedSlotRootIds), ...preOpenedDirs.rootIds, ...postOpenedDirs.rootIds]);
  const packed = packDeliveredPassagesForReader({
    finalRecall, initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses,
    admittedRootIds, openedSlotKeys: pointerAcq.openedSlotKeys, openedSlotCoverage: pointerAcq.openedSlotCoverage,
    ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }), maxPackedPassages: 84
  });
  const totalPackedChars = packed.passages.reduce((sum, item) => sum + item.content.length, 0);
  const shouldRunMap = packed.passages.length > 24 || totalPackedChars > 12_000;
  const converged = shouldRunMap
    ? await convergeQaCandidates({ delivered: packed.passages, question: input.question, questionDate: input.questionDate, chat: input.chat, forceMap: true })
    : { candidates: packed.passages, pinnedExcerpts: [], matchedQuotes: [], mapInvoked: false };
  const rawDistilledPassages = converged.mapInvoked ? mergeTopAnchorsWithMapHits(converged.candidates, packed.passages, converged.matchedQuotes) : [...packed.passages];
  const distilledPassages = converged.mapInvoked ? compactPostMapDistilledPassages(rawDistilledPassages, packed.tierByObjectId, converged.matchedQuotes) : rawDistilledPassages;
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
      proposalStatus: proposed.status
    }
  };
}
