import {
  CallerObservationProposalSchema, CallerTaskEvidenceRequestSchema, ObservationMeasureSchema, canonicalJson,
  type CallerObservationProposal, type CallerTaskEvidenceRequest, type ObservationIdentitySort,
  type ObservationMeasure, type PremiseGoal, type RealizationState, type TaskObjective
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import type { CandidateSpanMenuEntry, UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";
import { asPublicRecord } from "./qa-public-recall.js";

export const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_OBSERVATION_PROPOSALS = 16;
const MAX_DIRECTORY_LABELS = 4;
const MAX_FOLLOWUP_QUERIES = 2;
const DIRECTORY_REF_RE = /^D\d{2,4}$/u;
const ENTITY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const OBS_REF_RE = /^C\d{1,4}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const NUMERIC_LITERAL_RE = /[-+]?(?:(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/gu;
const UNSPACED_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WEEKDAY_TO_ISO: Readonly<Record<string, string>> = {
  monday: "1", mon: "1", "1": "1", tuesday: "2", tue: "2", tues: "2", "2": "2",
  wednesday: "3", wed: "3", "3": "3", thursday: "4", thu: "4", thur: "4", thurs: "4", "4": "4",
  friday: "5", fri: "5", "5": "5", saturday: "6", sat: "6", "6": "6", sunday: "7", sun: "7", "7": "7"
};

const PROPOSAL_GROUNDING_SYSTEM = [
  "Select unopened directory refs [D01..Dm], optional followup_queries, and candidate span observations over [C01..Ck] for Question.",
  "Return ONE JSON object only:",
  '{"directory_refs":[string],"followup_queries":[string],"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","entity_slug":string,"event_start_date":"YYYY-MM-DD","event_end_date":"YYYY-MM-DD","time_quote":string,"weekday":string,"weekdays":[string],"recurrence_slot":string,"measure":{"value":number,"unit":string,"kind":"extensive"|"intensive","state_key":string}|null,"value_quote":string,"state_value":string,"goal_ids":[string],"supersedes_ref":string}]}',
  "1. directory_refs: Pick 1..4 D<m> refs from Unopened directory lines with concrete instances, items, events, or status clues not yet in Candidate spans ([] only when none apply).",
  "2. followup_queries: Emit 0..2 concise <=8-word queries (distinct from prior queries, or []) ONLY when Candidate spans expose an unresolved intermediate referent, work, organization, event, or alias.",
  "3. observations: Up to 16 entries (emit separate entries for the same ref if it states multiple items/people/weekdays, or use weekdays). Set subject_match='false' whenever a fact belongs to another speaker/person; set category_match='true' when the span attests a qualifying item, state, or Premise goal endpoint ('false' if unrelated, 'unknown' only if ambiguous).",
  "4. Temporal & numeric grounding: Emit event_start_date, event_end_date, and verbatim proper-substring time_quote ONLY when the span states a date or relative period (start=end for a specific day; start<end covering the full window for imprecise periods like 'last week' or date ranges; omit all three when undated so recorded= governs). Emit measure + verbatim value_quote ONLY for explicit numeric literals in the span (omit measure when counting unnumbered items; identity_quotient counts items). Set goal_ids when [Premise goals] are given, and supersedes_ref 'C<j>' when updating a prior ref."
].join("\n");

export interface BuiltTaskEvidenceProposals {
  readonly request: CallerTaskEvidenceRequest;
  readonly status: "ok" | "empty" | "fallback";
  readonly count: number;
  readonly directoryRefs: readonly string[];
  readonly followupQueries: readonly string[];
}

export function parseJsonLenient(raw: string): Record<string, unknown> | undefined {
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

function normalizeIsoWeekday(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(WEEKDAY_TO_ISO, key) ? WEEKDAY_TO_ISO[key] : undefined;
}

function parseValidIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return undefined;
  const y = Number(trimmed.slice(0, 4)), m = Number(trimmed.slice(5, 7)), d = Number(trimmed.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? trimmed : undefined;
}

type NumericSpanToken = Readonly<{ start: number; end: number; value: number }>;

function exactNumericMatch(tokVal: number, targetVal: number): boolean {
  if (targetVal === 0 || tokVal === 0) return tokVal === 0 && targetVal === 0;
  if (Math.sign(tokVal) !== Math.sign(targetVal)) return false;
  return Math.abs(tokVal - targetVal) <= 1e-12 * Math.max(Math.abs(tokVal), Math.abs(targetVal));
}

function isIdentifierLetter(ch: string): boolean {
  return (ch === "_" || /\p{L}/u.test(ch)) && !UNSPACED_SCRIPT_RE.test(ch);
}

function hasTrailingIdentifierDigits(text: string, from: number): boolean {
  let sawIdLetter = false;
  for (let pos = from; pos < text.length; ) {
    const cp = text.codePointAt(pos)!;
    const ch = String.fromCodePoint(cp);
    pos += cp > 0xffff ? 2 : 1;
    if (isIdentifierLetter(ch)) {
      sawIdLetter = true;
      continue;
    }
    return sawIdLetter && /\p{Nd}/u.test(ch);
  }
  return false;
}

function extractSpanNumericTokens(text: string): readonly NumericSpanToken[] {
  const out: NumericSpanToken[] = [];
  for (const match of text.matchAll(NUMERIC_LITERAL_RE)) {
    if (match.index === undefined) continue;
    let start = match.index;
    const end = start + match[0].length;
    const prevSign = start > 0 ? text.slice(Math.max(0, start - 2), start).match(/[\s\S]$/u)?.[0] : undefined;
    if ((match[0][0] === "-" || match[0][0] === "+") && prevSign !== undefined && (/\p{Nd}/u.test(prevSign) || isIdentifierLetter(prevSign) || prevSign === ")")) start += 1;
    const prev = start > 0 ? text.slice(Math.max(0, start - 2), start).match(/[\s\S]$/u)?.[0] : undefined;
    if (prev !== undefined && (/\p{Nd}/u.test(prev) || isIdentifierLetter(prev) || prev === ".")) continue;
    const next = end < text.length ? text.slice(end, Math.min(text.length, end + 2)).match(/^[\s\S]/u)?.[0] : undefined;
    if (next !== undefined && (/\p{Nd}/u.test(next) || next === "_" || (next === "." && end + 1 < text.length && /\d/u.test(text[end + 1]!)))) continue;
    if (hasTrailingIdentifierDigits(text, end)) continue;
    const parsed = Number(text.slice(start, end).replace(/,/gu, ""));
    if (Number.isFinite(parsed)) out.push({ start, end, value: parsed });
  }
  return out;
}

function findUnSplitSubstring(text: string, quote: string, numericSpans: readonly NumericSpanToken[]): string | undefined {
  if (quote.length === 0) return undefined;
  let leftIdx = 0, rightIdx = 0;
  for (let pos = text.indexOf(quote); pos >= 0; pos = text.indexOf(quote, pos + 1)) {
    const end = pos + quote.length;
    while (leftIdx < numericSpans.length && numericSpans[leftIdx]!.end <= pos) leftIdx += 1;
    while (rightIdx < numericSpans.length && numericSpans[rightIdx]!.end <= end) rightIdx += 1;
    const splitsLeft = leftIdx < numericSpans.length && numericSpans[leftIdx]!.start < pos;
    const splitsRight = rightIdx < numericSpans.length && numericSpans[rightIdx]!.start < end;
    if (!splitsLeft && !splitsRight) return quote;
  }
  return undefined;
}

function parseObservationMeasure(raw: unknown): ObservationMeasure | undefined {
  const rec = asPublicRecord(raw);
  if (rec === undefined || rec.basis === "singular_instance") return undefined;
  const rawKey = typeof rec.state_key === "string" ? rec.state_key.trim() : "";
  const parsed = ObservationMeasureSchema.safeParse({
    value: rec.value,
    unit: typeof rec.unit === "string" ? rec.unit.trim() : rec.unit,
    kind: rec.kind,
    ...(rec.basis === undefined ? {} : { basis: rec.basis }),
    ...(rawKey.length === 0 ? {} : { state_key: rawKey })
  });
  return parsed.success ? parsed.data : undefined;
}

function buildSortAlignedBindings(
  identitySort: ObservationIdentitySort | undefined, slug: string | undefined, weekday: string | undefined,
  recurrenceSlot: string | undefined, stateKey: string | undefined, hasReferentJoin: boolean
): Record<string, string> {
  const bindings: Record<string, string> = {};
  if (identitySort?.kind === "event_instance") {
    if (slug !== undefined) bindings.event_instance = slug;
  } else if (identitySort?.kind === "recurrence_slot" && identitySort.projection === "activity_slot") {
    if (slug !== undefined) bindings.activity = slug;
    if (recurrenceSlot !== undefined) bindings.recurrence_slot = recurrenceSlot;
  } else if (identitySort === undefined || identitySort.kind === "entity") {
    if (slug !== undefined) bindings.entity = slug;
  }
  if (hasReferentJoin && slug !== undefined) bindings.referent = slug;
  if (weekday !== undefined) bindings.weekday = weekday;
  if (stateKey !== undefined) bindings.state_key = stateKey;
  return bindings;
}

interface StagedProposal { readonly proposal: CallerObservationProposal; readonly rawSupersedesRef: string }

function parseObservationProposals(
  rawList: unknown, byRef: ReadonlyMap<string, CandidateSpanMenuEntry>,
  identitySort?: ObservationIdentitySort, premiseGoals?: readonly PremiseGoal[]
): CallerObservationProposal[] {
  const isWeekdaySort = identitySort?.kind === "recurrence_slot" && identitySort.projection === "weekday";
  const validGoalIds = new Set((premiseGoals ?? []).map((g) => g.goal_id));
  const hasReferentJoin = (premiseGoals ?? []).some((g) => g.join_vars?.includes("referent") === true);
  const staged: StagedProposal[] = [], refIndices = new Map<string, number[]>(), seenOperands = new Set<string>();
  for (const rawObs of Array.isArray(rawList) ? rawList.slice(0, 24) : []) {
    if (staged.length >= MAX_OBSERVATION_PROPOSALS) break;
    const obs = asPublicRecord(rawObs);
    const ref = typeof obs?.ref === "string" ? obs.ref.trim().toUpperCase() : "";
    const target = byRef.get(ref);
    if (target === undefined) continue;
    const subj = obs?.subject_match === "false" || obs?.subject_match === "unknown" ? obs.subject_match : "true";
    const cat = obs?.category_match === "false" || obs?.category_match === "unknown" ? obs.category_match : "true";
    const real = obs?.realization_state === "realized_historical" || obs?.realization_state === "planned_or_hypothetical" || obs?.realization_state === "unknown"
      ? obs.realization_state : "realized_current";
    const slug = typeof obs?.entity_slug === "string" && ENTITY_SLUG_RE.test(obs.entity_slug.trim()) ? obs.entity_slug.trim() : undefined;
    const recurrenceSlot = typeof obs?.recurrence_slot === "string" && ENTITY_SLUG_RE.test(obs.recurrence_slot.trim().toLowerCase())
      ? obs.recurrence_slot.trim().toLowerCase() : undefined;
    const rawState = typeof obs?.state_value === "string" ? obs.state_value.trim() : "";
    const stateValue = rawState.length > 0 && rawState.length <= 256 ? rawState : undefined;
    const goalIds = validGoalIds.size === 0 || !Array.isArray(obs?.goal_ids) ? []
      : [...new Set(obs.goal_ids.filter((g): g is string => typeof g === "string" && validGoalIds.has(g.trim())).map((g) => g.trim()))].slice(0, 16);

    const spanTokens = extractSpanNumericTokens(target.text);
    const hasEventBounds = obs?.event_start_date !== undefined || obs?.event_end_date !== undefined;
    const legacyDate = hasEventBounds ? undefined : parseValidIsoDate(obs?.effective_date);
    const startDate = hasEventBounds ? parseValidIsoDate(obs?.event_start_date) : legacyDate;
    const endDate = hasEventBounds ? parseValidIsoDate(obs?.event_end_date) : legacyDate;
    const rawTimeQuote = typeof obs?.time_quote === "string" ? obs.time_quote.trim() : "";
    const validTimeQuote = startDate !== undefined && endDate !== undefined && startDate <= endDate && rawTimeQuote.length > 0 && rawTimeQuote !== target.text.trim()
      ? findUnSplitSubstring(target.text, rawTimeQuote, spanTokens)
      : undefined;
    const temporalReading = validTimeQuote !== undefined && startDate !== undefined && endDate !== undefined
      ? { kind: "interval" as const, start_iso: `${startDate}T00:00:00.000Z`, end_iso: `${endDate}T23:59:59.999Z`, time_span_id: target.spanId, caller_time_quote: validTimeQuote }
      : { kind: "undated" as const };

    let measure = parseObservationMeasure(obs?.measure);
    const rawValueQuote = typeof obs?.value_quote === "string" ? obs.value_quote.trim() : "";
    let valueQuote = rawValueQuote.length > 0 ? findUnSplitSubstring(target.text, rawValueQuote, spanTokens) : undefined;
    if (measure === undefined) {
      valueQuote = undefined;
    } else {
      const matchedSpanTok = spanTokens.find((t) => exactNumericMatch(t.value, measure!.value));
      if (matchedSpanTok === undefined) {
        measure = undefined;
        valueQuote = undefined;
      } else if (valueQuote === undefined || !extractSpanNumericTokens(valueQuote).some((t) => exactNumericMatch(t.value, measure!.value))) {
        valueQuote = target.text.slice(matchedSpanTok.start, matchedSpanTok.end);
      }
    }

    const multiWeekdays = Array.isArray(obs?.weekdays) ? [...new Set(obs.weekdays.map(normalizeIsoWeekday).filter((w): w is string => w !== undefined))] : [];
    const singleWeekday = normalizeIsoWeekday(obs?.weekday);
    const weekdaySlots: Array<string | undefined> = multiWeekdays.length > 0 ? multiWeekdays : [singleWeekday];
    const supRef = typeof obs?.supersedes_ref === "string" ? obs.supersedes_ref.trim().toUpperCase() : "";

    for (const weekday of weekdaySlots) {
      if (staged.length >= MAX_OBSERVATION_PROPOSALS) break;
      const canonicalKey = slug ?? (isWeekdaySort ? weekday : undefined);
      const operandKey = canonicalJson([
        ref, subj, cat, real, canonicalKey ?? "", weekday ?? "", recurrenceSlot ?? "", stateValue ?? "",
        temporalReading.kind === "interval" ? `${temporalReading.start_iso}..${temporalReading.end_iso}` : "",
        measure === undefined ? null : [measure.value, measure.unit, measure.kind, measure.basis ?? "", measure.state_key ?? ""],
        goalIds
      ]);
      if (seenOperands.has(operandKey)) continue;
      const bindings = buildSortAlignedBindings(identitySort, slug, weekday, recurrenceSlot, measure?.state_key, hasReferentJoin);
      const cand = CallerObservationProposalSchema.safeParse({
        observation_id: `prop-${staged.length + 1}`, mention_span_id: target.spanId,
        exposure_start_byte: target.startByte, exposure_end_byte: target.endByte,
        ...(target.deliveryId !== undefined && target.label !== undefined ? { delivery_id: target.deliveryId, label: target.label } : { source_target: target.sourceTarget }),
        ...(valueQuote === undefined ? {} : { value_quote: valueQuote }),
        subject_match: subj, category_match: cat, realization_state: real, temporal_reading: temporalReading,
        ...(canonicalKey === undefined ? {} : { canonical_key: canonicalKey }),
        ...(Object.keys(bindings).length === 0 ? {} : { bindings }),
        ...(goalIds.length === 0 ? {} : { goal_ids: goalIds }),
        ...(measure === undefined ? {} : { measure }),
        ...(stateValue === undefined ? {} : { state_value: stateValue })
      });
      if (!cand.success) continue;
      seenOperands.add(operandKey);
      const list = refIndices.get(ref) ?? [];
      list.push(staged.length);
      refIndices.set(ref, list);
      staged.push({ proposal: cand.data, rawSupersedesRef: supRef });
    }
  }
  return resolveAcyclicSupersessions(staged, refIndices);
}

function resolveAcyclicSupersessions(
  staged: readonly StagedProposal[], refIndices: ReadonlyMap<string, readonly number[]>
): CallerObservationProposal[] {
  const proposals = staged.map((s) => s.proposal), supersedesIdx = new Map<number, number>();
  const wouldCycle = (childIdx: number, targetIdx: number): boolean => {
    const visited = new Set<number>([childIdx]);
    for (let cur: number | undefined = targetIdx; cur !== undefined; cur = supersedesIdx.get(cur)) {
      if (visited.has(cur)) return true;
      visited.add(cur);
    }
    return false;
  };
  for (let i = 0; i < staged.length; i += 1) {
    const supRef = staged[i]!.rawSupersedesRef;
    if (!OBS_REF_RE.test(supRef)) continue;
    let candidates = (refIndices.get(supRef) ?? []).filter((idx) => idx !== i);
    const ck = proposals[i]!.canonical_key, sk = proposals[i]!.measure?.state_key;
    if (ck !== undefined) candidates = candidates.filter((idx) => proposals[idx]!.canonical_key === ck);
    if (sk !== undefined) candidates = candidates.filter((idx) => proposals[idx]!.measure?.state_key === sk);
    if (candidates.length !== 1) continue;
    const targetIdx = candidates[0]!;
    if (wouldCycle(i, targetIdx)) continue;
    const updated = CallerObservationProposalSchema.safeParse({ ...proposals[i]!, supersedes_observation_id: proposals[targetIdx]!.observation_id });
    if (!updated.success) continue;
    proposals[i] = updated.data;
    supersedesIdx.set(i, targetIdx);
  }
  return proposals;
}

/** Merges primary and incremental Call-2 observation proposals, re-indexing `prop-1..prop-N` and stripping truncated supersessions. */
export function mergeObservationProposals(
  first: readonly CallerObservationProposal[], second: readonly CallerObservationProposal[]
): CallerObservationProposal[] {
  const out: CallerObservationProposal[] = [];
  for (const batch of [first, second]) {
    const idMap = new Map<string, string>();
    const pending = batch.slice(0, MAX_OBSERVATION_PROPOSALS - out.length);
    for (let i = 0; i < pending.length; i += 1) idMap.set(pending[i]!.observation_id, `prop-${out.length + i + 1}`);
    for (const p of pending) {
      const { supersedes_observation_id: rawSup, ...rest } = p;
      const remappedSup = rawSup === undefined ? undefined : idMap.get(rawSup);
      out.push({
        ...rest,
        observation_id: idMap.get(p.observation_id)!,
        ...(remappedSup === undefined ? {} : { supersedes_observation_id: remappedSup })
      });
    }
  }
  return out;
}

/** Builds grounded observation proposals plus directory/followup selections via 1 bounded call. */
export async function buildTaskEvidenceProposals(input: Readonly<{
  question: string; questionDate: string; objective: TaskObjective; identitySort?: ObservationIdentitySort;
  subjectRequirement?: "any" | "attributed_match"; allowedRealizationStates?: readonly RealizationState[];
  premiseGoals?: readonly PremiseGoal[]; premiseDescriptions?: readonly string[];
  priorQueries: readonly string[]; menu: readonly CandidateSpanMenuEntry[]; dirMenu: readonly UnopenedDirectoryMenuEntry[]; chat: QaChatFn;
}>): Promise<BuiltTaskEvidenceProposals> {
  const baseContract = {
    objective: input.objective,
    ...(input.identitySort === undefined ? {} : { identity_sort: input.identitySort }),
    ...(input.subjectRequirement === undefined ? {} : { subject_requirement: input.subjectRequirement }),
    ...(input.allowedRealizationStates === undefined ? {} : { allowed_realization_states: input.allowedRealizationStates }),
    ...(input.premiseGoals === undefined || input.premiseGoals.length === 0 ? {} : { premise_goals: input.premiseGoals })
  };
  const fallback = (status: "empty" | "fallback"): BuiltTaskEvidenceProposals => ({
    request: CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: baseContract }),
    status, count: 0, directoryRefs: [], followupQueries: []
  });
  if (input.menu.length === 0 && input.dirMenu.length === 0) return fallback("empty");
  const byRef = new Map(input.menu.map((m) => [m.ref, m])), dirByRef = new Map(input.dirMenu.map((d) => [d.ref, d]));
  const menuText = input.menu.length > 0 ? input.menu.map((m) => {
    const rec = m.recordedAt ? ` | recorded=${formatIsoWithUtcWeekday(m.recordedAt) ?? m.recordedAt}` : "";
    const sp = m.speaker ? ` | speaker=${m.speaker}` : "";
    return `[${m.ref}${rec}${sp}] "${m.text.replace(/\s+/gu, " ").trim()}"`;
  }).join("\n") : "(none)";
  const goalsSection = input.premiseGoals !== undefined && input.premiseGoals.length > 0
    ? `\n\n[Premise goals]\n${input.premiseGoals.map((g, i) => `${g.goal_id}: ${input.premiseDescriptions?.[i] ?? g.goal_id}`).join("\n")}` : "";
  const dirSection = input.dirMenu.length > 0
    ? `\n\nUnopened directory lines:\n${input.dirMenu.map((d) => `[${d.ref}${d.date ? ` | date=${d.date}` : ""}] ${d.line.replace(/\s+/gu, " ").trim().slice(0, 200)}`).join("\n")}` : "";
  try {
    const raw = await input.chat(PROPOSAL_GROUNDING_SYSTEM, `Current date: ${input.questionDate}\nQuestion: ${input.question}\n\nCandidate spans:\n${menuText}${goalsSection}${dirSection}`);
    const parsed = parseJsonLenient(raw);
    if (parsed === undefined || (!Array.isArray(parsed.observations) && !Array.isArray(parsed.directory_refs) && !Array.isArray(parsed.followup_queries))) {
      return fallback("fallback");
    }
    const proposals = parseObservationProposals(parsed.observations, byRef, input.identitySort, input.premiseGoals);
    const directoryRefs: string[] = [], seenDirRefs = new Set<string>();
    for (const rawRef of Array.isArray(parsed.directory_refs) ? parsed.directory_refs : []) {
      const ref = typeof rawRef === "string" ? rawRef.trim().toUpperCase() : "";
      if (!DIRECTORY_REF_RE.test(ref) || !dirByRef.has(ref) || seenDirRefs.has(ref)) continue;
      seenDirRefs.add(ref); directoryRefs.push(ref);
      if (directoryRefs.length >= MAX_DIRECTORY_LABELS) break;
    }
    const seenQueries = new Set(input.priorQueries.map((q) => q.trim().toLowerCase()));
    const followupQueries: string[] = [];
    for (const item of Array.isArray(parsed.followup_queries) ? parsed.followup_queries : []) {
      const cleaned = typeof item === "string" ? item.trim().slice(0, 160) : "";
      if (cleaned.length < 2 || seenQueries.has(cleaned.toLowerCase())) continue;
      seenQueries.add(cleaned.toLowerCase()); followupQueries.push(cleaned);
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
