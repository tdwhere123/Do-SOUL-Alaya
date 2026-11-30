import {
  CallerObservationProposalSchema, CallerQueryCoordinatesSchema, CallerTaskEvidenceRequestSchema,
  type CallerObservationProposal, type CallerQueryCoordinates, type CallerTaskEvidenceRequest,
  type ObservationIdentitySort, type TaskObjective
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { convergeQaCandidates } from "./qa-chunked-reader.js";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import {
  buildPostMergePinnedExcerpts, collectCandidateSpanMenu, collectUnopenedDirectoryMenu,
  compactPostMapDistilledPassages, mergeTopAnchorsWithMapHits, resolveCandidateOrigin, surfaceTokenSet,
  type CandidateSpanMenuEntry, type UnopenedDirectoryMenuEntry
} from "./qa-navigator-pack.js";
import {
  acquirePublicQaPassages, collectZeroPrefixCoveredRootIds, planAdjacentFrontierContinuations,
  planDeterministicOpenPointers, recordOpenedPointerSlot, type OpenedSlotCoverage, type PublicQaAcquisitionStats
} from "./qa-public-acquisition.js";
import { asPublicRecord, collectDirectoryRows, collectOpenPointerRows, collectPublicRecallRows, publicRecallContentText } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday, packDeliveredPassagesForReader } from "./qa-session-passage-pack.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const DIRECTORY_REF_RE = /^D\d{2,4}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const ENTITY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_BRIDGE_QUERIES = 6;
const MAX_DIRECTORY_LABELS = 4;
const MAX_FOLLOWUP_QUERIES = 2;
const MAX_OPEN_POINTER_TOTAL = 32;
const PREFER_ZERO_START_UNDER_BYTES = 18_432;
const CORPUS_DATE_SLACK_MS = 14 * 86_400_000;
const COORDINATE_PLANNER_SYSTEM = [
  "Plan bounded public memory navigation for Question given Current date, Initial snippets, and Directory lines.",
  "Return ONE JSON object only with this exact schema:",
  '{"question_time_intervals":[],"evidence_conditions":[{"statement":string,"speaker":"user"|"assistant","anchors":[string]}],"bridge_queries":[string],"directory_labels":[string],"objective_kind":"open_qa"|"exact_count"|"enumerate"|"latest","identity_sort":"entity"|"event_instance"|"weekday_slot"|"activity_slot"}',
  "1. question_time_intervals: DEFAULT TO []. Emit [{\"start\":\"YYYY-MM-DD\",\"end\":\"YYYY-MM-DD\"}] ONLY when Question restricts a recent relative conversation window anchored to Current date (e.g. past N days/weeks/months, last week/month; widen by +-3 days). NEVER emit intervals for open-ended 'When/Where/How many...' questions or historical years/months recounted in later conversations.",
  "2. bridge_queries (2..6 genuinely diverse queries, <=8 words each): Formulate distinct queries spanning separate factual facets, works/media used, concrete daily actions speakers actually utter, social/work roles, and indirect referents rather than near-duplicate rephrasings (omit metadata-only calendar month names).",
  "3. directory_labels (0..4 labels like R25 or R06): Select Directory labels not yet in pool, or Initial snippet labels whose adjacent turns in the same session likely contain the missing detail.",
  "4. evidence_conditions (0..2 items): Expected atomic statement(s) with speaker ('user' or 'assistant') and 1..4 short anchor words."
].join("\n");
const PROPOSAL_GROUNDING_SYSTEM = [
  "Select unopened directory refs [D01..Dm] and optional followup_queries when needed, plus candidate span handles [C01..Ck] relevant to Question.",
  "Return ONE JSON object only:",
  '{"directory_refs":[string],"followup_queries":[string],"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","entity_slug":string}]}',
  "Select 1..4 D<m> refs in directory_refs from Unopened directory lines whenever they show additional concrete instances, items/dishes/works, events, places, or status clues not already covered in Candidate spans ([] only when none apply). Emit followup_queries (0..2 concise <=8-word queries, distinct from prior queries, or []) ONLY when Candidate spans reveal an unresolved intermediate referent, work, organization, event, or alias needed elsewhere. Include up to 12 refs present in Candidate spans in observations (subject_match='false' when only another speaker; realization_state='planned_or_hypothetical' for unexecuted plans; lowercase alphanumeric entity_slug when clear, else empty string)."
].join("\n");

export interface NavigationPlan {
  readonly status: "ok" | "fallback"; readonly queryCoordinates?: CallerQueryCoordinates;
  readonly bridgeQueries: readonly string[]; readonly directoryLabels: readonly string[];
  readonly objective: TaskObjective; readonly identitySort?: ObservationIdentitySort;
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

function parseJsonLenient(raw: string): Record<string, unknown> | undefined {
  const trimmed = raw.trim();
  const start = trimmed.indexOf("{"), end = trimmed.lastIndexOf("}");
  for (const cand of start >= 0 && end > start ? [trimmed, trimmed.slice(start, end + 1)] : [trimmed]) {
    try {
      const rec = asPublicRecord(JSON.parse(cand));
      if (rec !== undefined) return rec;
    } catch { continue; }
  }
  return undefined;
}

function buildPublicRecallArgs(
  query: string, isoClock: string | undefined, maxResults: number,
  options?: Readonly<{
    includeIssuedSpans?: boolean; queryCoordinates?: CallerQueryCoordinates;
    taskEvidence?: CallerTaskEvidenceRequest; responseView?: "passage" | "full";
  }>
): Record<string, unknown> {
  return {
    query,
    ...(isoClock === undefined || isoClock.length === 0 ? {} : { source_observed_at: isoClock }),
    max_results: maxResults, scope_class: "project", enumeration_policy: "native_query",
    result_kind_view: "source_only", response_view: options?.responseView ?? "full",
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

function parseNavigationPlan(
  raw: string,
  question: string,
  validLabels: ReadonlySet<string>,
  corpusBounds: { readonly minMs: number; readonly maxMs: number } | undefined
): NavigationPlan {
  const rec = parseJsonLenient(raw);
  if (rec === undefined) return { status: "fallback", bridgeQueries: [], directoryLabels: [], objective: { kind: "open_qa" } };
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
  const rawConditions = Array.isArray(rec.evidence_conditions) ? rec.evidence_conditions.slice(0, 2) : [];
  const coordCandidate = CallerQueryCoordinatesSchema.safeParse({
    ...(intervals.length > 0 ? { question_time: { intervals } } : {}),
    ...(rawConditions.length > 0 ? { evidence_conditions: rawConditions, evidence_relation: "derived" as const } : {})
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
  return {
    status: "ok",
    ...(coordCandidate.success && Object.keys(coordCandidate.data).length > 0 ? { queryCoordinates: coordCandidate.data } : {}),
    bridgeQueries, directoryLabels, objective,
    ...(identitySort === undefined ? {} : { identitySort })
  };
}

/** Plans public coordinates, multi-hop bridge queries, and directory opens in 1 bounded LLM call. */
export async function planPublicRecallNavigation(input: Readonly<{
  question: string; questionDate: string; initialRecall: unknown; chat: QaChatFn;
}>): Promise<NavigationPlan> {
  const validLabels = new Set<string>([
    ...collectDirectoryRows(input.initialRecall).filter((r) => r.in_pool !== true && typeof r.label === "string").map((r) => String(r.label)),
    ...collectPublicRecallRows(input.initialRecall).map((r, i) => typeof r.label === "string" ? r.label : `R${String(i + 1).padStart(2, "0")}`)
  ]);
  const corpusBounds = collectObservedCorpusDayBounds(input.initialRecall);
  try {
    return parseNavigationPlan(
      await input.chat(COORDINATE_PLANNER_SYSTEM, formatPlannerInput(input.question, input.questionDate, input.initialRecall)),
      input.question, validLabels, corpusBounds
    );
  } catch {
    return { status: "fallback", bridgeQueries: [], directoryLabels: [], objective: { kind: "open_qa" } };
  }
}

async function buildTaskEvidenceProposals(input: Readonly<{
  question: string; questionDate: string; plan: NavigationPlan; priorQueries: readonly string[];
  menu: readonly CandidateSpanMenuEntry[]; dirMenu: readonly UnopenedDirectoryMenuEntry[]; chat: QaChatFn;
}>): Promise<{
  readonly request: CallerTaskEvidenceRequest; readonly status: "ok" | "empty" | "fallback";
  readonly count: number; readonly directoryRefs: readonly string[]; readonly followupQueries: readonly string[];
}> {
  const baseContract = { objective: input.plan.objective, ...(input.plan.identitySort === undefined ? {} : { identity_sort: input.plan.identitySort }) };
  const fallback = (status: "empty" | "fallback") => ({
    request: CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: baseContract }),
    status, count: 0, directoryRefs: [] as readonly string[], followupQueries: [] as readonly string[]
  });
  if (input.menu.length === 0 && input.dirMenu.length === 0) return fallback("empty");
  const byRef = new Map(input.menu.map((m) => [m.ref, m])), dirByRef = new Map(input.dirMenu.map((d) => [d.ref, d]));
  const menuText = input.menu.length > 0 ? input.menu.map((m) => `[${m.ref}] "${m.text.replace(/\s+/gu, " ").trim()}"`).join("\n") : "(none)";
  const dirSection = input.dirMenu.length > 0
    ? `\n\nUnopened directory lines:\n${input.dirMenu.map((d) => `[${d.ref}${d.date ? ` | date=${d.date}` : ""}] ${d.line.replace(/\s+/gu, " ").trim().slice(0, 200)}`).join("\n")}` : "";
  try {
    const raw = await input.chat(PROPOSAL_GROUNDING_SYSTEM, `Current date: ${input.questionDate}\nQuestion: ${input.question}\n\nCandidate spans:\n${menuText}${dirSection}`);
    const parsed = parseJsonLenient(raw);
    if (parsed === undefined || (!Array.isArray(parsed.observations) && !Array.isArray(parsed.directory_refs) && !Array.isArray(parsed.followup_queries))) {
      return fallback("fallback");
    }
    const proposals: CallerObservationProposal[] = [], seenRefs = new Set<string>();
    for (const rawObs of Array.isArray(parsed.observations) ? parsed.observations.slice(0, 12) : []) {
      const obs = asPublicRecord(rawObs);
      const ref = typeof obs?.ref === "string" ? obs.ref.trim().toUpperCase() : "";
      const target = byRef.get(ref);
      if (target === undefined || seenRefs.has(ref)) continue;
      seenRefs.add(ref);
      const subj = obs?.subject_match === "false" || obs?.subject_match === "unknown" ? obs.subject_match : "true";
      const cat = obs?.category_match === "false" || obs?.category_match === "unknown" ? obs.category_match : "true";
      const real = obs?.realization_state === "realized_historical" || obs?.realization_state === "planned_or_hypothetical" || obs?.realization_state === "unknown"
        ? obs.realization_state : "realized_current";
      const slug = typeof obs?.entity_slug === "string" && ENTITY_SLUG_RE.test(obs.entity_slug.trim()) ? obs.entity_slug.trim() : undefined;
      const cand = CallerObservationProposalSchema.safeParse({
        observation_id: `prop-${proposals.length + 1}`, mention_span_id: target.spanId, exposure_start_byte: target.startByte, exposure_end_byte: target.endByte,
        ...(target.deliveryId !== undefined && target.label !== undefined ? { delivery_id: target.deliveryId, label: target.label } : { source_target: target.sourceTarget }),
        subject_match: subj, category_match: cat, realization_state: real, ...(slug === undefined ? {} : { canonical_key: slug, bindings: { entity: slug } })
      });
      if (cand.success) proposals.push(cand.data);
    }
    const directoryRefs: string[] = [], seenDirRefs = new Set<string>();
    for (const rawRef of Array.isArray(parsed.directory_refs) ? parsed.directory_refs : []) {
      if (typeof rawRef !== "string") continue;
      const ref = rawRef.trim().toUpperCase();
      if (!DIRECTORY_REF_RE.test(ref) || !dirByRef.has(ref) || seenDirRefs.has(ref)) continue;
      seenDirRefs.add(ref);
      directoryRefs.push(ref);
      if (directoryRefs.length >= MAX_DIRECTORY_LABELS) break;
    }
    const seenQueries = new Set(input.priorQueries.map((q) => q.trim().toLowerCase()));
    const followupQueries: string[] = [];
    for (const item of Array.isArray(parsed.followup_queries) ? parsed.followup_queries : []) {
      if (typeof item !== "string") continue;
      const cleaned = item.trim().slice(0, 160);
      if (cleaned.length < 2 || seenQueries.has(cleaned.toLowerCase())) continue;
      seenQueries.add(cleaned.toLowerCase());
      followupQueries.push(cleaned);
      if (followupQueries.length >= MAX_FOLLOWUP_QUERIES) break;
    }
    return {
      request: CallerTaskEvidenceRequestSchema.parse({
        mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: baseContract,
        ...(proposals.length === 0 ? {} : { observation_proposals: proposals })
      }),
      status: proposals.length > 0 ? "ok" : "empty", count: proposals.length, directoryRefs, followupQueries
    };
  } catch { return fallback("fallback"); }
}

interface HybridPointerAcquisitionState {
  readonly pointerResponses: unknown[];
  readonly initialShortTurnIndices: number[];
  readonly stats: {
    openPointerAttempts: number; openPointerCalls: number; openPointerFailures: number;
    incompleteContinuations: number; directoryOpens: number; shortTurnExpansions: number;
  };
  readonly openedSlotKeys: Set<string>;
  readonly openedSlotRootIds: Map<string, string>;
  readonly openedSlotCoverage: Map<string, OpenedSlotCoverage>;
}

function mergeAcquisitionState(target: HybridPointerAcquisitionState, acq: Awaited<ReturnType<typeof acquirePublicQaPassages>>): void {
  for (const key of acq.openedSlotKeys) target.openedSlotKeys.add(key);
  for (const [key, rootId] of acq.openedSlotRootIds) target.openedSlotRootIds.set(key, rootId);
  for (const [key, cov] of acq.openedSlotCoverage) target.openedSlotCoverage.set(key, cov);
  const baseOffset = target.pointerResponses.length;
  for (const idx of acq.shortTurnResponseIndices ?? []) target.initialShortTurnIndices.push(baseOffset + idx);
  target.pointerResponses.push(...acq.pointerResponses);
  target.stats.openPointerAttempts += acq.stats.openPointerAttempts;
  target.stats.openPointerCalls += acq.stats.openPointerCalls;
  target.stats.openPointerFailures += acq.stats.openPointerFailures;
  target.stats.incompleteContinuations += acq.stats.incompleteContinuations;
  target.stats.directoryOpens += acq.stats.directoryOpens;
  target.stats.shortTurnExpansions += acq.stats.shortTurnExpansions;
}

async function acquireHybridPointers(input: Readonly<{
  question: string; initialRecall: unknown; directoryLabels: readonly string[];
  bridgeQueries: readonly string[]; bridgeResponses: readonly unknown[];
  openFullPointer: (args: Record<string, unknown>) => Promise<unknown>;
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

async function openPostBridgeDirectoriesAndFrontier(
  pointerAcq: HybridPointerAcquisitionState, selectedDirRefs: readonly string[], dirMenu: readonly UnopenedDirectoryMenuEntry[],
  followupRecalls: readonly Readonly<{ query: string; response: unknown }>[], openFullPointer: (args: Record<string, unknown>) => Promise<unknown>
): Promise<ReadonlySet<string>> {
  const dirByRef = new Map(dirMenu.map((d) => [d.ref, d]));
  const postBridgeDirRootIds = new Set<string>(), prependedDirResponses: unknown[] = [];
  const tryOpen = async (
    args: Record<string, unknown>, kind: "continue_incomplete" | "open_directory" | "expand_short_turn", dest: unknown[] = pointerAcq.pointerResponses
  ): Promise<unknown> => {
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
  };
  const maxDirOpens = Math.min(3, MAX_OPEN_POINTER_TOTAL - pointerAcq.stats.openPointerAttempts);
  for (const ref of selectedDirRefs) {
    if (prependedDirResponses.length >= maxDirOpens || pointerAcq.stats.openPointerAttempts >= MAX_OPEN_POINTER_TOTAL) break;
    const entry = dirByRef.get(ref);
    if (entry === undefined) continue;
    const resp = await tryOpen({ delivery_id: entry.deliveryId, label: entry.label, byte_budget: 24_576, adjacent_turns: 2 }, "open_directory", prependedDirResponses);
    if (resp === undefined) continue;
    const rootId = pointerAcq.openedSlotRootIds.get(`${entry.deliveryId}:${entry.label}`) ??
      asPublicRecord(asPublicRecord(resp)?.target)?.root_id ?? asPublicRecord(collectOpenPointerRows(resp)[0]?.target)?.root_id;
    if (typeof rootId === "string" && rootId.length > 0) postBridgeDirRootIds.add(rootId);
  }
  if (prependedDirResponses.length > 0) pointerAcq.pointerResponses.unshift(...prependedDirResponses);
  const seenFollowupKeys = new Set<string>();
  const followupQueues = followupRecalls.map((fq) =>
    planDeterministicOpenPointers(fq.response, fq.query, MAX_OPEN_POINTER_TOTAL, [], PREFER_ZERO_START_UNDER_BYTES)
  );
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
        used += 1; progressed = true; await tryOpen(step.args, step.kind); break;
      }
    }
  }
  const shiftedPriorityIndices = pointerAcq.initialShortTurnIndices.map((idx) => idx + prependedDirResponses.length);
  const openedRootIds = collectZeroPrefixCoveredRootIds(pointerAcq.pointerResponses, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
  const remFrontier = MAX_OPEN_POINTER_TOTAL - pointerAcq.stats.openPointerAttempts, hop2Responses: unknown[] = [];
  for (const frontierArgs of remFrontier > 0 ? planAdjacentFrontierContinuations(pointerAcq.pointerResponses, openedRootIds, Math.min(6, remFrontier), shiftedPriorityIndices) : []) {
    await tryOpen(frontierArgs, "expand_short_turn", hop2Responses);
  }
  if (hop2Responses.length > 0) pointerAcq.pointerResponses.push(...hop2Responses);
  const remFrontier2 = MAX_OPEN_POINTER_TOTAL - pointerAcq.stats.openPointerAttempts;
  const openedAfterHop2 = collectZeroPrefixCoveredRootIds(pointerAcq.pointerResponses, pointerAcq.openedSlotRootIds, pointerAcq.openedSlotCoverage);
  for (const hop3Args of hop2Responses.length > 0 && remFrontier2 > 0 ? planAdjacentFrontierContinuations(hop2Responses, openedAfterHop2, Math.min(4, remFrontier2)) : []) {
    await tryOpen(hop3Args, "expand_short_turn");
  }
  return postBridgeDirRootIds;
}

function fillDirectoryRefs(
  chosen: readonly string[], menuEntries: readonly UnopenedDirectoryMenuEntry[], focus: ReadonlySet<string>
): readonly string[] {
  if (chosen.length >= 3 || menuEntries.length === 0) return chosen;
  const seen = new Set(chosen);
  const ranked = menuEntries.map((d, idx) => {
    if (seen.has(d.ref)) return { ref: d.ref, overlap: 0, idx };
    let overlap = 0;
    for (const tok of surfaceTokenSet(d.line)) if (focus.has(tok)) overlap += 1;
    return { ref: d.ref, overlap, idx };
  }).filter((x) => x.overlap >= 2).sort((a, b) => b.overlap - a.overlap || a.idx - b.idx);
  return [...chosen, ...ranked.slice(0, 3 - chosen.length).map((x) => x.ref)];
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

/** Executes the bounded 2-call public navigation, hybrid pointer expansion, and server-bound proposal loop. */
export async function runPublicQaNavigation(input: RunPublicQaNavigationInput): Promise<PublicQaNavigationResult> {
  const initialRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 24, { includeIssuedSpans: true }));
  const plan = await planPublicRecallNavigation({ question: input.question, questionDate: input.questionDate, initialRecall, chat: input.chat });
  const timeOnlyCoords = plan.queryCoordinates?.question_time !== undefined ? { question_time: plan.queryCoordinates.question_time } : undefined;
  const bridgeQueries = plan.bridgeQueries.length > 0 ? plan.bridgeQueries : timeOnlyCoords !== undefined ? [input.question] : [];
  const bridgeResponses: unknown[] = [];
  for (const bq of bridgeQueries) bridgeResponses.push(await input.runRecall(buildPublicRecallArgs(bq, input.isoClock, 24, { includeIssuedSpans: true, ...(timeOnlyCoords === undefined ? {} : { queryCoordinates: timeOnlyCoords }) })));
  const openFullPointer = async (args: Record<string, unknown>) => input.runOpenPointer({ ...args, response_view: "full", include_issued_spans: true });
  const pointerAcq = await acquireHybridPointers({ question: input.question, initialRecall, directoryLabels: plan.directoryLabels, bridgeQueries, bridgeResponses, openFullPointer });
  const focusTokens = surfaceTokenSet([input.question, ...bridgeQueries].join(" "));
  const menu = collectCandidateSpanMenu([initialRecall, ...bridgeResponses], pointerAcq.pointerResponses, focusTokens);
  const dirMenu = collectUnopenedDirectoryMenu([...bridgeResponses, initialRecall], new Set([...pointerAcq.openedSlotKeys, ...pointerAcq.openedSlotRootIds.keys()]));
  const proposed = await buildTaskEvidenceProposals({ question: input.question, questionDate: input.questionDate, plan, priorQueries: [input.question, ...bridgeQueries], menu, dirMenu, chat: input.chat });
  const followupRecalls: Array<{ readonly query: string; readonly response: unknown }> = [];
  for (const fq of proposed.followupQueries) {
    const resp = await input.runRecall(buildPublicRecallArgs(fq, input.isoClock, 24, { includeIssuedSpans: true, ...(timeOnlyCoords === undefined ? {} : { queryCoordinates: timeOnlyCoords }) }));
    bridgeResponses.push(resp); followupRecalls.push({ query: fq, response: resp });
  }
  const selectedDirRefs = fillDirectoryRefs(proposed.directoryRefs, dirMenu, focusTokens);
  const postBridgeDirRootIds = await openPostBridgeDirectoriesAndFrontier(pointerAcq, selectedDirRefs, dirMenu, followupRecalls, openFullPointer);
  const finalRecallOpts = { responseView: "full" as const, ...(timeOnlyCoords === undefined ? {} : { queryCoordinates: timeOnlyCoords }) };
  let effectiveTaskEvidence = proposed.request, finalRecall: unknown;
  try {
    finalRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...finalRecallOpts, taskEvidence: effectiveTaskEvidence }));
  } catch {
    effectiveTaskEvidence = CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: proposed.request.contract });
    finalRecall = await input.runRecall(buildPublicRecallArgs(input.question, input.isoClock, 20, { ...finalRecallOpts, taskEvidence: effectiveTaskEvidence }));
  }
  const admittedRootIds = new Set([...collectAdmittedObjectKeys(effectiveTaskEvidence, pointerAcq.openedSlotRootIds), ...postBridgeDirRootIds]);
  const packed = packDeliveredPassagesForReader({
    finalRecall, initialRecall, bridgeResponses, pointerResponses: pointerAcq.pointerResponses,
    admittedRootIds, openedSlotKeys: pointerAcq.openedSlotKeys, openedSlotCoverage: pointerAcq.openedSlotCoverage,
    ...(input.workspaceId === undefined ? {} : { workspaceId: input.workspaceId }), maxPackedPassages: 84
  });
  const totalPackedChars = packed.passages.reduce((sum, item) => sum + item.content.length, 0);
  const shouldRunMap = packed.passages.length > 54 || totalPackedChars > 22_000;
  const converged = shouldRunMap
    ? await convergeQaCandidates({ delivered: packed.passages, question: input.question, questionDate: input.questionDate, chat: input.chat, forceMap: true })
    : { candidates: packed.passages, pinnedExcerpts: [], matchedQuotes: [], mapInvoked: false };
  const rawDistilledPassages = converged.mapInvoked ? mergeTopAnchorsWithMapHits(converged.candidates, packed.passages, converged.matchedQuotes) : [...packed.passages];
  const distilledPassages = converged.mapInvoked
    ? compactPostMapDistilledPassages(rawDistilledPassages, packed.tierByObjectId, converged.matchedQuotes)
    : rawDistilledPassages;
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
      issuedSpansOffered: menu.length, admittedProposalsSent: effectiveTaskEvidence.observation_proposals?.length ?? 0,
      proposalStatus: proposed.status
    }
  };
}
