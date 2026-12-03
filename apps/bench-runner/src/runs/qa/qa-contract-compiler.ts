import {
  BridgeRecallHintSchema, CallerQueryCoordinatesSchema, ObservationIdentitySortSchema, PremiseGoalSchema, TaskObjectiveSchema,
  TaskTemporalRequirementSchema, ftsSurfaceTokens, normalizeObservationInstantToUtc,
  type BridgeRecallHint, type CallerQueryCoordinates, type ObservationIdentitySort, type PremiseGoal, type RealizationState,
  type TaskObjective, type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import type { QaChatFn } from "./qa-chat.js";

import { asPublicRecord, collectDeliveredLabelsForRecall, collectDirectoryRows, collectPublicRecallRows, publicRecallContentText } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import { normalizeBindingValueForKey, normalizePremiseVarKey, normalizeTargetSubject, parseJsonLenient, parseValidIsoDate } from "./qa-proposal-grounding.js";
import { buildTaskEvidenceContractRequest } from "./qa-task-evidence-proposals.js";
const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_BRIDGE_QUERIES = 6;
const MAX_DIRECTORY_LABELS = 4;
const MAX_EVIDENCE_CONDITIONS = 4;
const DEFAULT_REALIZATION_STATES: readonly RealizationState[] = ["realized_current", "realized_historical"];
const HYPOTHETICAL_REALIZATION_STATES: readonly RealizationState[] = ["realized_current", "realized_historical", "planned_or_hypothetical"];
export const COORDINATE_PLANNER_SYSTEM = [
  "Plan bounded public memory navigation for Question given Current date, Initial snippets, and Directory lines.",
  "Return ONE JSON object only:",
  '{"question_time_intervals":[],"qualifying_time_intervals":[],"as_of_date":"YYYY-MM-DD"|null,"evidence_conditions":[{"statement":string,"speaker":"user"|"assistant","anchors":[string]}],"bridge_queries":[string],"directory_labels":[string],"objective_kind":"open_qa"|"exact_count"|"enumerate"|"latest"|"at_least_k","threshold_k":integer|null,"identity_sort":"entity"|"event_instance"|"weekday_slot"|"activity_slot"|"holder_item_class"|null,"holders":[string],"subject_requirement":"attributed_match"|"any","target_subject":string|null,"include_hypothetical":boolean,"premise_mode":"none"|"endpoint_delta"|"same_referent_join"|"actor_endpoint_delta","premise_descriptions":[string],"premise_goals":[{"goal_id":string,"predicate":string,"endpoint_order":0|1,"join_vars":[string],"output_vars":[string],"focus_tokens":[string],"required_bindings":{string:string}}]}',
  "1. target_subject: the person/holder asked about, or 'user' for first-person; null when subject_requirement is 'any'.",
  "2. bridge_queries: 2..6 concise 2..5-word lexical probes covering BOTH direct terms AND indirect behavioral/evidence clues (actions, activities, items, or status events that imply the asked attribute, device, or relationship) — not full question sentences.",
  "3. question_time_intervals filter conversation RECORDING dates (date= on snippets). qualifying_time_intervals are event calendar ranges. When Question states a relative period anchored to Current date, emit a concrete padded [YYYY-MM-DD, YYYY-MM-DD] window around the implied recording date (for example ±3 days around a week-ago date). Emit [] for both when Question has no time restriction. Never copy unrelated snippet dates. as_of_date only for an explicit historical cutoff earlier than Current date.",
  "4. identity_sort is null for open_qa and latest. Use weekday_slot whenever counting or listing distinct days of the week or weekly schedule frequency; activity_slot for recurring classes; event_instance for events/trips; holder_item_class with holders for shared classes; else entity. objective_kind: exact_count for count questions; enumerate when the answer asks for a plural set or list. For either, plan to find all distinct qualifying items across sessions, including items beyond the initial snippets. Use at_least_k only with explicit threshold_k; else open_qa.",
  "5. premise_goals: two or more distinct facts the answer needs (endpoint_order 0 then 1 for a date difference; join_vars for a shared role). Omit for a single fact. Use snake_case roles matching [a-z][a-z0-9_]{0,31}.",
  "6. directory_labels: 0..4 unread Directory labels or snippet labels needing adjacent turns.",
  "7. evidence_conditions: 0..4 atomic statements with speaker ('assistant' only when the AI Assistant stated the fact) and 1..4 exact Question-substring anchors.",
  "8. include_hypothetical: true for preferences, plans, recommendations, or scheduled events."
].join("\n");
export interface NavigationPlan {
  readonly status: "ok" | "fallback"; readonly queryCoordinates?: CallerQueryCoordinates;
  readonly bridgeQueries: readonly string[]; readonly bridgeHints: readonly BridgeRecallHint[]; readonly directoryLabels: readonly string[];
  readonly objective: TaskObjective; readonly identitySort?: ObservationIdentitySort;
  readonly subjectRequirement: "any" | "attributed_match"; readonly targetSubject?: string;
  readonly allowedRealizationStates: readonly RealizationState[]; readonly temporalRequirement?: TaskTemporalRequirement;
  readonly premiseGoals?: readonly PremiseGoal[]; readonly premiseDescriptions?: readonly string[];
}
export function resolveContractClockIso(isoClock: string | undefined, questionDate: string): string | undefined {
  for (const raw of [isoClock, questionDate]) {
    const trimmed = raw?.trim();
    if (trimmed !== undefined && normalizeObservationInstantToUtc(trimmed) !== undefined) return trimmed;
  }
  const dayMs = parseUtcCalendarDayMs(questionDate);
  return dayMs !== undefined ? new Date(dayMs).toISOString() : undefined;
}
function sliceCaseInsensitiveMatch(haystack: string, needle: string): string | undefined {
  const trimmed = needle.trim();
  if (trimmed.length === 0) return undefined;
  const lowerNeedle = trimmed.toLowerCase(), lowerHaystack = haystack.toLowerCase(), idx = lowerHaystack.indexOf(lowerNeedle);
  if (idx < 0) return undefined;
  if (lowerHaystack.length === haystack.length) return haystack.slice(idx, idx + lowerNeedle.length);
  const startMap: number[] = [], endMap: number[] = [];
  for (let i = 0; i < haystack.length; ) {
    const cp = haystack.codePointAt(i)!, w = cp > 0xffff ? 2 : 1, len = haystack.slice(i, i + w).toLowerCase().length;
    for (let k = 0; k < len; k += 1) { startMap.push(i); endMap.push(i + w); }
    i += w;
  }
  return haystack.slice(startMap[idx]!, endMap[idx + lowerNeedle.length - 1]!);
}
function matchQueryAnchors(queryText: string, anchors: readonly unknown[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const rawAnchor of anchors) {
    if (typeof rawAnchor !== "string") continue;
    const exact = sliceCaseInsensitiveMatch(queryText, rawAnchor);
    if (exact !== undefined && !seen.has(exact)) { seen.add(exact); out.push(exact); if (out.length >= 8) break; }
  }
  return out;
}
/** Keeps valid `evidence_conditions` on follow-up/bridge queries via case-insensitive exact substring slicing. */
export function adaptCoordinatesForQuery(
  coords: CallerQueryCoordinates | undefined, queryText: string
): CallerQueryCoordinates | undefined {
  if (coords === undefined || coords.evidence_conditions === undefined || coords.evidence_conditions.length === 0) return coords;
  const filtered = coords.evidence_conditions.map((cond) => ({
    ...cond, anchors: matchQueryAnchors(queryText, cond.anchors)
  }));
  const kept = coords.evidence_relation === "derived" ? filtered : filtered.filter((cond) => cond.anchors.length > 0);
  if (kept.length === 0) return coords.question_time === undefined ? undefined : { question_time: coords.question_time };
  return { ...coords, evidence_conditions: kept };
}
const MONTH_INDEX_BY_NAME: Readonly<Record<string, number>> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6,
  jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
};
const EN_AS_OF_RE = /\bas of\s+(?:([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?|(\d{4})-(\d{2})-(\d{2})|(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?)\b/iu;
const CJK_AS_OF_RE = /截至\s*(\d{4})?[年/-]?(\d{1,2})[月/-](\d{1,2})/u;
export function extractExplicitAsOfDate(question: string, clockIso?: string): string | undefined {
  const defaultYear = clockIso !== undefined && /^\d{4}/u.test(clockIso) ? Number(clockIso.slice(0, 4)) : undefined;
  const maxIsoDate = clockIso !== undefined && /^\d{4}-\d{2}-\d{2}/u.test(clockIso) ? clockIso.slice(0, 10) : undefined;
  const en = EN_AS_OF_RE.exec(question), cjk = en === null ? CJK_AS_OF_RE.exec(question) : null;
  const ymd = en !== null && en[1] !== undefined && en[2] !== undefined ? [en[3] !== undefined ? Number(en[3]) : defaultYear, MONTH_INDEX_BY_NAME[en[1].toLowerCase()], Number(en[2])]
    : en !== null && en[4] !== undefined ? [Number(en[4]), Number(en[5]), Number(en[6])]
    : en !== null && en[7] !== undefined ? [en[9] !== undefined ? Number(en[9]) : defaultYear, Number(en[7]), Number(en[8])]
    : cjk !== null ? [cjk[1] !== undefined ? Number(cjk[1]) : defaultYear, Number(cjk[2]), Number(cjk[3])] : undefined;
  if (ymd === undefined || ymd[0] === undefined || ymd[1] === undefined || ymd[2] === undefined) return undefined;
  const iso = parseValidIsoDate(`${String(ymd[0]).padStart(4, "0")}-${String(ymd[1]).padStart(2, "0")}-${String(ymd[2]).padStart(2, "0")}`);
  return iso !== undefined && (maxIsoDate === undefined || iso <= maxIsoDate) ? iso : undefined;
}
function parseDateIntervals(raw: unknown): Array<{ readonly start: string; readonly end: string }> {
  return (Array.isArray(raw) ? raw : []).flatMap((item) => {
    const pair = Array.isArray(item) && item.length >= 2 ? { start: item[0], end: item[1] } : asPublicRecord(item);
    const s = parseValidIsoDate(pair?.start), e = parseValidIsoDate(pair?.end);
    return s !== undefined && e !== undefined && s <= e ? [{ start: s, end: e }] : [];
  }).slice(0, 4);
}
function compileTemporalRequirementFromIntervals(
  intervals: readonly Readonly<{ start: string; end: string }>[] | undefined, clockIso: string | undefined
): TaskTemporalRequirement | undefined {
  if (intervals === undefined || intervals.length === 0 || clockIso === undefined) return undefined;
  const isoIntervals = intervals.slice(0, 16).map((iv) => ({ start_iso: `${iv.start}T00:00:00.000Z`, end_iso: `${iv.end}T23:59:59.999Z` }));
  const parsed = TaskTemporalRequirementSchema.safeParse({
    kind: "within_window", start_iso: isoIntervals.reduce((min, iv) => (iv.start_iso < min ? iv.start_iso : min), isoIntervals[0]!.start_iso),
    end_iso: isoIntervals.reduce((max, iv) => (iv.end_iso > max ? iv.end_iso : max), isoIntervals[0]!.end_iso),
    intervals: isoIntervals, interpretation_clock: clockIso
  });
  return parsed.success ? parsed.data : undefined;
}
export function compileTemporalRequirement(
  coords: CallerQueryCoordinates | undefined, clockIso: string | undefined
): TaskTemporalRequirement | undefined {
  return compileTemporalRequirementFromIntervals(coords?.question_time?.intervals, clockIso);
}
function dedupeStatements(items: readonly unknown[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const cleaned = raw.trim().slice(0, 200);
    if (cleaned.length === 0 || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase()); out.push(cleaned);
    if (out.length >= 4) break;
  }
  return out;
}
function normalizePremiseVarList(raw: unknown): readonly string[] | null | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  const out: string[] = [], seen = new Set<string>();
  for (const item of raw) {
    const key = normalizePremiseVarKey(item);
    if (key === undefined) return null;
    if (!seen.has(key)) { seen.add(key); out.push(key); }
  }
  return out.slice(0, 8);
}
function normalizeRequiredBindings(raw: unknown): Readonly<Record<string, string>> | null | undefined {
  if (raw === undefined) return undefined;
  const rec = asPublicRecord(raw);
  if (rec === undefined) return null;
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(rec)) {
    const key = normalizePremiseVarKey(rawKey), val = key === undefined ? undefined : normalizeBindingValueForKey(key, rawVal);
    if (key === undefined || val === undefined) return null;
    out[key] = val;
  }
  return Object.keys(out).length > 16 ? null : out;
}
function compileStructuredPremiseGoals(rawGoals: unknown): { readonly goals: PremiseGoal[]; readonly descs: string[] } | undefined {
  if (!Array.isArray(rawGoals) || rawGoals.length < 2) return undefined;
  const goals: PremiseGoal[] = [], descs: string[] = [], seenIds = new Set<string>();
  for (const [idx, rawGoal] of rawGoals.slice(0, 4).entries()) {
    const rec = asPublicRecord(rawGoal);
    if (rec === undefined) continue;
    const goalId = typeof rec.goal_id === "string" && rec.goal_id.trim().length > 0 ? rec.goal_id.trim().slice(0, 64) : `g${idx + 1}`;
    if (seenIds.has(goalId)) continue;
    const joinVars = normalizePremiseVarList(rec.join_vars);
    const outputVars = normalizePremiseVarList(rec.output_vars);
    const requiredBindings = normalizeRequiredBindings(rec.required_bindings);
    if (joinVars === null || outputVars === null || requiredBindings === null) continue;
    const predicate = typeof rec.predicate === "string" && rec.predicate.trim().length > 0 ? rec.predicate.trim().slice(0, 200) : undefined;
    const focusTokens = Array.isArray(rec.focus_tokens) ? [...new Set(rec.focus_tokens.filter((v): v is string => typeof v === "string" && v.trim().length > 0).map((v) => v.trim().slice(0, 128)))].slice(0, 16) : undefined;
    const endpointOrder = rec.endpoint_order === 0 || rec.endpoint_order === 1 ? rec.endpoint_order : undefined;
    const parsed = PremiseGoalSchema.safeParse({
      goal_id: goalId, ...(endpointOrder === undefined ? {} : { endpoint_order: endpointOrder }),
      ...(joinVars === undefined || joinVars.length === 0 ? {} : { join_vars: joinVars }),
      ...(outputVars === undefined || outputVars.length === 0 ? {} : { output_vars: outputVars }),
      ...(focusTokens === undefined || focusTokens.length === 0 ? {} : { focus_tokens: focusTokens }),
      ...(predicate === undefined ? {} : { predicate }),
      ...(requiredBindings === undefined || Object.keys(requiredBindings).length === 0 ? {} : { required_bindings: requiredBindings }),
      ...(typeof rec.support_role === "string" ? { support_role: rec.support_role } : {})
    });
    if (!parsed.success) continue;
    seenIds.add(goalId); goals.push(parsed.data); descs.push(predicate ?? goalId);
  }
  return goals.length >= 2 ? { goals, descs } : undefined;
}
function compilePremiseGoals(
  rec: Record<string, unknown>, validConditions: readonly Readonly<{ statement: string }>[]
): { readonly premiseGoals?: readonly PremiseGoal[]; readonly premiseDescriptions?: readonly string[] } {
  const structured = compileStructuredPremiseGoals(rec.premise_goals);
  if (structured !== undefined) return { premiseGoals: structured.goals, premiseDescriptions: structured.descs };
  const mode = rec.premise_mode;
  const isKnownMode = mode === "endpoint_delta" || mode === "same_referent_join" || mode === "actor_endpoint_delta";
  const distinctDescs = dedupeStatements(Array.isArray(rec.premise_descriptions) ? rec.premise_descriptions : []);
  const distinctConds = dedupeStatements(validConditions.map((c) => c.statement));
  const predicates = distinctDescs.length >= 2 ? distinctDescs : distinctConds;
  if (!isKnownMode || predicates.length < 2) return {};
  const goals: PremiseGoal[] = predicates.map((predicate, idx) => ({
    goal_id: `g${idx + 1}`,
    ...((mode === "endpoint_delta" || mode === "actor_endpoint_delta") && idx < 2 ? { endpoint_order: idx as 0 | 1 } : {}),
    ...(mode === "same_referent_join" ? { join_vars: ["referent"] } : mode === "actor_endpoint_delta" ? { join_vars: ["actor"] } : {}),
    predicate
  }));
  return { premiseGoals: goals, premiseDescriptions: predicates };
}
function formatPlannerInput(question: string, questionDate: string, initialRecall: unknown): string {
  const snippetLines = collectPublicRecallRows(initialRecall).slice(0, 14).map((row, idx) => {
    const st = asPublicRecord(row.source_time), date = st?.kind === "known" && typeof st.at === "string" ? st.at.slice(0, 10) : "";
    const label = typeof row.label === "string" ? row.label : `R${String(idx + 1).padStart(2, "0")}`;
    return `[${label}${date ? ` | date=${date}` : ""}] ${publicRecallContentText(row).replace(/\s+/gu, " ").trim().slice(0, 280)}`;
  });
  const deliveredLabels = collectDeliveredLabelsForRecall(initialRecall);
  const dirLines = collectDirectoryRows(initialRecall)
    .filter((entry) => typeof entry.label === "string" && !deliveredLabels.has(entry.label) && typeof entry.line === "string")
    .slice(0, 28)
    .map((entry) => `[${String(entry.label)}${typeof entry.date === "string" ? ` | date=${entry.date.slice(0, 10)}` : ""}] ${String(entry.line).slice(0, 200)}`);
  return [`Current date: ${formatIsoWithUtcWeekday(questionDate) ?? questionDate}`, `Question: ${question}`,
    `Initial snippets:\n${snippetLines.length > 0 ? snippetLines.join("\n") : "(none)"}`,
    `Directory lines:\n${dirLines.length > 0 ? dirLines.join("\n") : "(none)"}`].join("\n\n");
}
function compileBridgeHints(queries: readonly string[]): BridgeRecallHint[] {
  const hints: BridgeRecallHint[] = [];
  for (const query of queries) {
    if (hints.length >= 6) break;
    const seen = new Set<string>(), tokens: string[] = [];
    for (const tok of ftsSurfaceTokens(query.normalize("NFKC").toLowerCase())) {
      if (tok.text.length === 0 || seen.has(tok.text) || tokens.length >= 16) continue;
      seen.add(tok.text); tokens.push(tok.text);
    }
    const parsed = tokens.length === 0 ? undefined : BridgeRecallHintSchema.safeParse({ query_hint: query.slice(0, 256), bridge_tokens: tokens });
    if (parsed?.success) hints.push(parsed.data);
  }
  return hints;
}
function fallbackNavigationPlan(question: string, clockIso?: string): NavigationPlan {
  const explicitAsOf = extractExplicitAsOfDate(question, clockIso);
  const asOfIso = explicitAsOf !== undefined ? `${explicitAsOf}T23:59:59.999Z` : undefined;
  return {
    status: "fallback", bridgeQueries: [], bridgeHints: [], directoryLabels: [],
    objective: { kind: "open_qa", ...(asOfIso === undefined ? {} : { as_of_iso: asOfIso }) },
    subjectRequirement: "any", allowedRealizationStates: DEFAULT_REALIZATION_STATES
  };
}
function compiledContractParses(plan: NavigationPlan): boolean {
  try {
    buildTaskEvidenceContractRequest(plan);
    return true;
  } catch {
    return false;
  }
}
function finalizeNavigationPlan(plan: NavigationPlan, question: string, clockIso?: string): NavigationPlan {
  if (plan.status === "fallback") return plan;
  if (compiledContractParses(plan)) return plan;
  const stripped: NavigationPlan = {
    ...plan, subjectRequirement: "any", bridgeHints: [],
    targetSubject: undefined, identitySort: undefined, premiseGoals: undefined, premiseDescriptions: undefined
  };
  return compiledContractParses(stripped) ? stripped : fallbackNavigationPlan(question, clockIso);
}
function compileIdentitySort(rec: Record<string, unknown>): ObservationIdentitySort | undefined {
  if (rec.identity_sort === "entity" || rec.identity_sort === "event_instance") return { kind: rec.identity_sort };
  if (rec.identity_sort === "weekday_slot") return { kind: "recurrence_slot", projection: "weekday" };
  if (rec.identity_sort === "activity_slot") return { kind: "recurrence_slot", projection: "activity_slot" };
  if (rec.identity_sort !== "holder_item_class" || !Array.isArray(rec.holders) || rec.holders.length > 16) return undefined;
  const holders = rec.holders.map((holder) => normalizeBindingValueForKey("holder", holder));
  if (holders.some((holder) => holder === undefined)) return undefined;
  const parsed = ObservationIdentitySortSchema.safeParse({ kind: "holder_item_class", holders: [...new Set(holders)] });
  return parsed.success ? parsed.data : undefined;
}
function compileObjective(rec: Record<string, unknown>, asOfIso?: string, clockIso?: string): TaskObjective {
  const asOf = asOfIso === undefined ? {} : { as_of_iso: asOfIso };
  if (rec.objective_kind === "latest") return { kind: "latest", ...(asOfIso === undefined && clockIso !== undefined ? { as_of_iso: clockIso } : asOf) };
  if (rec.objective_kind === "exact_count" || rec.objective_kind === "enumerate") return { kind: rec.objective_kind, ...asOf };
  if (rec.objective_kind === "at_least_k") {
    const parsed = TaskObjectiveSchema.safeParse({ kind: "at_least_k", threshold_k: rec.threshold_k, ...asOf });
    if (parsed.success) return parsed.data;
  }
  return { kind: "open_qa", ...asOf };
}
export type PlannerObservedContext = Readonly<{ minIsoDate?: string; hasAssistantTurns?: boolean }>;
export function parseNavigationPlan(
  raw: string, question: string, validLabels: ReadonlySet<string>, clockIso?: string, observedContext?: PlannerObservedContext
): NavigationPlan {
  const rec = parseJsonLenient(raw);
  if (rec === undefined) return fallbackNavigationPlan(question, clockIso);
  const maxIsoDate = clockIso !== undefined && /^\d{4}-\d{2}-\d{2}/u.test(clockIso) ? clockIso.slice(0, 10) : undefined;
  const minAllowedDayMs = observedContext?.minIsoDate !== undefined ? (parseUtcCalendarDayMs(observedContext.minIsoDate) ?? 0) - 120 * 86_400_000 : undefined;
  const clampInterval = (iv: Readonly<{ start: string; end: string }>) => {
    if (maxIsoDate !== undefined && iv.start > maxIsoDate) return [];
    const end = maxIsoDate !== undefined && iv.end > maxIsoDate ? maxIsoDate : iv.end;
    return (minAllowedDayMs !== undefined && (parseUtcCalendarDayMs(end) ?? Infinity) < minAllowedDayMs) || iv.start > end ? [] : [{ start: iv.start, end }];
  };
  const intervals = parseDateIntervals(rec.question_time_intervals).flatMap(clampInterval);
  const qualifyingIntervals = parseDateIntervals(rec.qualifying_time_intervals).flatMap(clampInterval);
  const validConditions = (Array.isArray(rec.evidence_conditions) ? rec.evidence_conditions : []).flatMap((rawCond) => {
    const cond = asPublicRecord(rawCond);
    if (cond === undefined) return [];
    const rawSpk = typeof cond.speaker === "string" ? cond.speaker.trim().toLowerCase() : "user";
    const speaker = rawSpk === "assistant" && observedContext?.hasAssistantTurns !== false ? "assistant" : "user";
    const parsedCond = CallerQueryCoordinatesSchema.safeParse({ evidence_conditions: [{ ...cond, speaker, anchors: matchQueryAnchors(question, Array.isArray(cond.anchors) ? cond.anchors : []) }], evidence_relation: "derived" });
    return parsedCond.success ? [parsedCond.data.evidence_conditions![0]!] : [];
  }).slice(0, MAX_EVIDENCE_CONDITIONS);
  const coordCandidate = CallerQueryCoordinatesSchema.safeParse({
    ...(intervals.length > 0 ? { question_time: { intervals } } : {}),
    ...(validConditions.length > 0 ? { evidence_conditions: validConditions, evidence_relation: "derived" as const } : {})
  });
  const queryCoordinates = coordCandidate.success && Object.keys(coordCandidate.data).length > 0 ? coordCandidate.data : undefined;
  const seenQ = new Set<string>([question.trim().toLowerCase()]), bridgeQueries: string[] = [];
  for (const item of Array.isArray(rec.bridge_queries) ? rec.bridge_queries : []) {
    if (typeof item !== "string") continue;
    const cleaned = item.trim().slice(0, 160);
    if (cleaned.length < 2 || seenQ.has(cleaned.toLowerCase())) continue;
    seenQ.add(cleaned.toLowerCase()); bridgeQueries.push(cleaned);
    if (bridgeQueries.length >= MAX_BRIDGE_QUERIES) break;
  }
  const directoryLabels = (Array.isArray(rec.directory_labels) ? rec.directory_labels : [])
    .filter((l): l is string => typeof l === "string" && RECALL_LABEL_RE.test(l) && validLabels.has(l)).slice(0, MAX_DIRECTORY_LABELS);
  const asOfDate = extractExplicitAsOfDate(question, clockIso) ?? parseValidIsoDate(rec.as_of_date);
  const asOfIso = asOfDate !== undefined ? `${asOfDate}T23:59:59.999Z` : undefined;
  const rawIdentitySort = compileIdentitySort(rec);
  const objective = rec.identity_sort === "holder_item_class" && rawIdentitySort === undefined ? compileObjective({ objective_kind: "open_qa" }, asOfIso) : compileObjective(rec, asOfIso, clockIso);
  const effectiveIdentitySort = objective.kind === "open_qa" || objective.kind === "latest" ? undefined : rawIdentitySort ?? ((objective.kind === "enumerate" || objective.kind === "exact_count") ? { kind: "entity" as const } : undefined);
  const subjectRequirement: "any" | "attributed_match" = rec.subject_requirement === "attributed_match" ? "attributed_match" : "any";
  const targetSubject = subjectRequirement === "attributed_match" ? normalizeTargetSubject(rec.target_subject) : undefined;
  const { premiseGoals, premiseDescriptions } = compilePremiseGoals(rec, validConditions);
  return finalizeNavigationPlan({
    status: "ok", ...(queryCoordinates === undefined ? {} : { queryCoordinates }),
    bridgeQueries, bridgeHints: compileBridgeHints(bridgeQueries), directoryLabels, objective, subjectRequirement,
    allowedRealizationStates: rec.include_hypothetical === true ? HYPOTHETICAL_REALIZATION_STATES : DEFAULT_REALIZATION_STATES,
    ...(targetSubject === undefined ? {} : { targetSubject }),
    ...(effectiveIdentitySort === undefined ? {} : { identitySort: effectiveIdentitySort }),
    temporalRequirement: (qualifyingIntervals.length > 0 ? compileTemporalRequirementFromIntervals(qualifyingIntervals, clockIso) : undefined) ?? { kind: "any" },
    ...(premiseGoals === undefined ? {} : { premiseGoals }), ...(premiseDescriptions === undefined ? {} : { premiseDescriptions })
  }, question, clockIso);
}
/** Plans public coordinates, multi-hop bridge queries, and full TaskContract in 1 bounded LLM call. */
export async function planPublicRecallNavigation(
  input: Readonly<{ question: string; questionDate: string; isoClock?: string; initialRecall: unknown; chat: QaChatFn }>
): Promise<NavigationPlan> {
  const recallRows = collectPublicRecallRows(input.initialRecall), dirRows = collectDirectoryRows(input.initialRecall);
  const validLabels = new Set<string>([
    ...dirRows.filter((r) => typeof r.label === "string").map((r) => String(r.label)),
    ...recallRows.map((r, i) => typeof r.label === "string" ? r.label : `R${String(i + 1).padStart(2, "0")}`)
  ]);
  const dayOf = (raw: unknown): string[] => {
    const d = typeof raw === "string" ? parseValidIsoDate(raw.slice(0, 10)) : undefined;
    return d === undefined ? [] : [d];
  };
  const observedDates = [
    ...recallRows.flatMap((row) => { const st = asPublicRecord(row.source_time); return st?.kind === "known" ? dayOf(st.at) : []; }),
    ...dirRows.flatMap((entry) => dayOf(entry.date))
  ];
  const clockIso = resolveContractClockIso(input.isoClock, input.questionDate);
  try {
    return parseNavigationPlan(
      await input.chat(COORDINATE_PLANNER_SYSTEM, formatPlannerInput(input.question, input.questionDate, input.initialRecall)),
      input.question, validLabels, clockIso, {
        ...(observedDates.length > 0 ? { minIsoDate: observedDates.reduce((min, d) => (d < min ? d : min)) } : {}),
        ...(recallRows.length > 0 ? { hasAssistantTurns: recallRows.some((row) => /(?:^|\n)Assistant:\s/u.test(publicRecallContentText(row))) } : {})
      }
    );
  } catch { return fallbackNavigationPlan(input.question, clockIso); }
}
