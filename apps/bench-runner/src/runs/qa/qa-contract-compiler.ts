import {
  CallerQueryCoordinatesSchema, PremiseGoalSchema, TaskTemporalRequirementSchema, normalizeObservationInstantToUtc,
  type CallerQueryCoordinates, type ObservationIdentitySort, type PremiseGoal, type RealizationState,
  type TaskObjective, type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import { parseUtcCalendarDayMs } from "./qa-answer-context.js";
import type { QaChatFn } from "./qa-chat.js";
import { normalizeBindingValueForKey, normalizePremiseVarKey } from "./qa-proposal-grounding.js";
import { asPublicRecord, collectDirectoryRows, collectPublicRecallRows, publicRecallContentText } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import { parseJsonLenient, parseValidIsoDate } from "./qa-task-evidence-proposals.js";

const RECALL_LABEL_RE = /^R\d{2,4}$/u;
const MAX_BRIDGE_QUERIES = 6;
const MAX_DIRECTORY_LABELS = 4;
const MAX_EVIDENCE_CONDITIONS = 4;
const DEFAULT_REALIZATION_STATES: readonly RealizationState[] = ["realized_current", "realized_historical"];
const HYPOTHETICAL_REALIZATION_STATES: readonly RealizationState[] = ["realized_current", "realized_historical", "planned_or_hypothetical"];

export const COORDINATE_PLANNER_SYSTEM = [
  "Plan bounded public memory navigation for Question given Current date, Initial snippets, and Directory lines.",
  "Return ONE JSON object only with this exact schema:",
  '{"question_time_intervals":[],"evidence_conditions":[{"statement":string,"speaker":"user"|"assistant","anchors":[string]}],"bridge_queries":[string],"directory_labels":[string],"objective_kind":"open_qa"|"exact_count"|"enumerate"|"latest","identity_sort":"entity"|"event_instance"|"weekday_slot"|"activity_slot","subject_requirement":"attributed_match"|"any","include_hypothetical":boolean,"premise_mode":"none"|"endpoint_delta"|"same_referent_join"|"actor_endpoint_delta","premise_descriptions":[string],"premise_goals":[{"goal_id":string,"predicate":string,"endpoint_order":0|1,"join_vars":[string],"output_vars":[string],"focus_tokens":[string],"required_bindings":{string:string}}]}',
  "1. question_time_intervals: DEFAULT TO []. Emit [{\"start\":\"YYYY-MM-DD\",\"end\":\"YYYY-MM-DD\"}] ONLY when Question restricts a recent relative window anchored to Current date (widen +-3 days); NEVER for open-ended When/Where/How-many or historical years.",
  "2. bridge_queries (2..6 diverse <=8-word queries): Do NOT echo distractors or channels already covered in Initial snippets; probe complementary hypotheses, the queried person's own status/family/life when snippets show another speaker, and concrete venues/items/substitutes.",
  "3. directory_labels (0..4 labels like R25): Select Directory labels not yet in pool, or Initial snippet labels needing adjacent turns.",
  "4. evidence_conditions (0..4 items): Expected atomic statement(s) with speaker ('user' or 'assistant') and 1..4 exact anchor words.",
  "5. subject_requirement: 'attributed_match' whenever Question asks about a specific person/speaker/user/possessor; 'any' only when ranging over all people.",
  "6. include_hypothetical: true ONLY when Question asks about preferences, ideals, plans, goals, wishes, recommendations, or future intentions.",
  "7. premise_mode & premise_descriptions: 'endpoint_delta' for time elapsed between two events [earlier, later]; 'same_referent_join' for one entity satisfying joint predicates [pred1, pred2, ...]; 'actor_endpoint_delta' for elapsed time across actor-joined events [earlier, later]; else 'none' with [].",
  "8. premise_goals (optional, omit or [] for simple single-premise questions): For multi-premise joins/deltas needing explicit join_vars, output_vars, or required_bindings, prefer canonical keys (referent, actor, entity, event_instance, state_key) or clean snake_case keys matching [a-z][a-z0-9_]{0,31}."
].join("\n");

export interface NavigationPlan {
  readonly status: "ok" | "fallback";
  readonly queryCoordinates?: CallerQueryCoordinates;
  readonly bridgeQueries: readonly string[];
  readonly directoryLabels: readonly string[];
  readonly objective: TaskObjective;
  readonly identitySort?: ObservationIdentitySort;
  readonly subjectRequirement: "any" | "attributed_match";
  readonly allowedRealizationStates: readonly RealizationState[];
  readonly temporalRequirement?: TaskTemporalRequirement;
  readonly premiseGoals?: readonly PremiseGoal[];
  readonly premiseDescriptions?: readonly string[];
}

export function resolveContractClockIso(isoClock: string | undefined, questionDate: string): string | undefined {
  if (isoClock !== undefined) {
    const trimmed = isoClock.trim();
    if (normalizeObservationInstantToUtc(trimmed) !== undefined) return trimmed;
  }
  const qTrimmed = questionDate.trim();
  if (normalizeObservationInstantToUtc(qTrimmed) !== undefined) return qTrimmed;
  const dayMs = parseUtcCalendarDayMs(questionDate);
  return dayMs !== undefined ? new Date(dayMs).toISOString() : undefined;
}

function sliceCaseInsensitiveMatch(haystack: string, needle: string): string | undefined {
  const trimmed = needle.trim();
  if (trimmed.length === 0) return undefined;
  const lowerNeedle = trimmed.toLowerCase(), lowerHaystack = haystack.toLowerCase();
  const idx = lowerHaystack.indexOf(lowerNeedle);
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
    if (exact !== undefined && !seen.has(exact)) {
      seen.add(exact); out.push(exact);
      if (out.length >= 8) break;
    }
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

export function compileTemporalRequirement(
  coords: CallerQueryCoordinates | undefined, clockIso: string | undefined
): TaskTemporalRequirement | undefined {
  const intervals = coords?.question_time?.intervals;
  if (intervals === undefined || intervals.length === 0 || clockIso === undefined) return undefined;
  const isoIntervals = intervals.slice(0, 16).map((iv) => ({
    start_iso: `${iv.start}T00:00:00.000Z`, end_iso: `${iv.end}T23:59:59.999Z`
  }));
  const startIso = isoIntervals.reduce((min, iv) => (iv.start_iso < min ? iv.start_iso : min), isoIntervals[0]!.start_iso);
  const endIso = isoIntervals.reduce((max, iv) => (iv.end_iso > max ? iv.end_iso : max), isoIntervals[0]!.end_iso);
  const parsed = TaskTemporalRequirementSchema.safeParse({
    kind: "within_window", start_iso: startIso, end_iso: endIso, intervals: isoIntervals, interpretation_clock: clockIso
  });
  return parsed.success ? parsed.data : undefined;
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
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const key = normalizePremiseVarKey(item);
    if (key === undefined) return null;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out.slice(0, 8);
}

function normalizeRequiredBindings(raw: unknown): Readonly<Record<string, string>> | null | undefined {
  if (raw === undefined) return undefined;
  const rec = asPublicRecord(raw);
  if (rec === undefined) return null;
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(rec)) {
    const key = normalizePremiseVarKey(rawKey);
    const val = key === undefined ? undefined : normalizeBindingValueForKey(key, rawVal);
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
      goal_id: goalId,
      ...(endpointOrder === undefined ? {} : { endpoint_order: endpointOrder }),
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

  if (isKnownMode && distinctDescs.length >= 2) {
    const goals: PremiseGoal[] = distinctDescs.map((predicate, idx) => ({
      goal_id: `g${idx + 1}`,
      ...((mode === "endpoint_delta" || mode === "actor_endpoint_delta") && idx < 2 ? { endpoint_order: idx as 0 | 1 } : {}),
      ...(mode === "same_referent_join" ? { join_vars: ["referent"] } : mode === "actor_endpoint_delta" ? { join_vars: ["actor"] } : {}),
      predicate
    }));
    return { premiseGoals: goals, premiseDescriptions: distinctDescs };
  }
  const derivedSource = isKnownMode && distinctDescs.length === 1 && distinctConds.length === 1
    ? dedupeStatements([...distinctDescs, ...distinctConds])
    : distinctConds;
  if ((isKnownMode || validConditions.length >= 2) && derivedSource.length >= 2) {
    const joinVar = mode === "actor_endpoint_delta" ? "actor" : "referent";
    const goals: PremiseGoal[] = derivedSource.map((predicate, idx) => ({
      goal_id: `g${idx + 1}`,
      ...((mode === "endpoint_delta" || mode === "actor_endpoint_delta") && idx < 2 ? { endpoint_order: idx as 0 | 1 } : {}),
      join_vars: [joinVar],
      predicate
    }));
    return { premiseGoals: goals, premiseDescriptions: derivedSource };
  }
  return {};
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

function fallbackNavigationPlan(): NavigationPlan {
  return {
    status: "fallback", bridgeQueries: [], directoryLabels: [], objective: { kind: "open_qa" },
    subjectRequirement: "any", allowedRealizationStates: DEFAULT_REALIZATION_STATES
  };
}

export function parseNavigationPlan(
  raw: string, question: string, validLabels: ReadonlySet<string>, clockIso?: string
): NavigationPlan {
  const rec = parseJsonLenient(raw);
  if (rec === undefined) return fallbackNavigationPlan();
  const intervals = (Array.isArray(rec.question_time_intervals) ? rec.question_time_intervals : [])
    .map(asPublicRecord)
    .flatMap((iv) => {
      const s = parseValidIsoDate(iv?.start), e = parseValidIsoDate(iv?.end);
      return s !== undefined && e !== undefined && s <= e ? [{ start: s, end: e }] : [];
    })
    .slice(0, 4);
  const validConditions = (Array.isArray(rec.evidence_conditions) ? rec.evidence_conditions : [])
    .flatMap((rawCond) => {
      const cond = asPublicRecord(rawCond);
      if (cond === undefined) return [];
      const anchors = matchQueryAnchors(question, Array.isArray(cond.anchors) ? cond.anchors : []);
      const parsedCond = CallerQueryCoordinatesSchema.safeParse({ evidence_conditions: [{ ...cond, anchors }], evidence_relation: "derived" });
      return parsedCond.success ? [parsedCond.data.evidence_conditions![0]!] : [];
    }).slice(0, MAX_EVIDENCE_CONDITIONS);
  const coordCandidate = CallerQueryCoordinatesSchema.safeParse({
    ...(intervals.length > 0 ? { question_time: { intervals } } : {}),
    ...(validConditions.length > 0 ? { evidence_conditions: validConditions, evidence_relation: "derived" as const } : {})
  });
  const queryCoordinates = coordCandidate.success && Object.keys(coordCandidate.data).length > 0 ? coordCandidate.data : undefined;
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
  const objective: TaskObjective = objRaw === "latest"
    ? { kind: "latest", ...(clockIso === undefined ? {} : { as_of_iso: clockIso }) }
    : objRaw === "exact_count" || objRaw === "enumerate" ? { kind: objRaw } : { kind: "open_qa" };
  const sortRaw = rec.identity_sort;
  const identitySort: ObservationIdentitySort | undefined = sortRaw === "event_instance" ? { kind: "event_instance" }
    : sortRaw === "weekday_slot" ? { kind: "recurrence_slot", projection: "weekday" }
      : sortRaw === "activity_slot" ? { kind: "recurrence_slot", projection: "activity_slot" }
        : sortRaw === "entity" ? { kind: "entity" } : undefined;
  const subjectRequirement = rec.subject_requirement === "attributed_match" ? "attributed_match" : "any";
  const allowedRealizationStates = rec.include_hypothetical === true ? HYPOTHETICAL_REALIZATION_STATES : DEFAULT_REALIZATION_STATES;
  const temporalRequirement = compileTemporalRequirement(queryCoordinates, clockIso);
  const { premiseGoals, premiseDescriptions } = compilePremiseGoals(rec, validConditions);
  return {
    status: "ok",
    ...(queryCoordinates === undefined ? {} : { queryCoordinates }),
    bridgeQueries, directoryLabels, objective, subjectRequirement, allowedRealizationStates,
    ...(identitySort === undefined ? {} : { identitySort }),
    ...(temporalRequirement === undefined ? {} : { temporalRequirement }),
    ...(premiseGoals === undefined ? {} : { premiseGoals }),
    ...(premiseDescriptions === undefined ? {} : { premiseDescriptions })
  };
}

/** Plans public coordinates, multi-hop bridge queries, and full TaskContract in 1 bounded LLM call. */
export async function planPublicRecallNavigation(
  input: Readonly<{ question: string; questionDate: string; isoClock?: string; initialRecall: unknown; chat: QaChatFn }>
): Promise<NavigationPlan> {
  const validLabels = new Set<string>([
    ...collectDirectoryRows(input.initialRecall).filter((r) => r.in_pool !== true && typeof r.label === "string").map((r) => String(r.label)),
    ...collectPublicRecallRows(input.initialRecall).map((r, i) => typeof r.label === "string" ? r.label : `R${String(i + 1).padStart(2, "0")}`)
  ]);
  const clockIso = resolveContractClockIso(input.isoClock, input.questionDate);
  try {
    return parseNavigationPlan(
      await input.chat(COORDINATE_PLANNER_SYSTEM, formatPlannerInput(input.question, input.questionDate, input.initialRecall)),
      input.question, validLabels, clockIso
    );
  } catch { return fallbackNavigationPlan(); }
}
