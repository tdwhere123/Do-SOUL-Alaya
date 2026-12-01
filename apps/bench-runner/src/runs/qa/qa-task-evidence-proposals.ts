import {
  CallerObservationProposalSchema, CallerTaskEvidenceRequestSchema, canonicalJson,
  type CallerEqualityEdgeProposal, type CallerObservationProposal, type CallerTaskEvidenceRequest,
  type ObservationIdentitySort, type PremiseGoal, type RealizationState,
  type TaskObjective, type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import {
  buildSortAlignedBindings, exactNumericMatch, extractSpanNumericTokens, findMatchingNumericQuote,
  normalizeCanonicalEntitySlug, normalizeIsoWeekday, observationStateKey, parseCustomObservationBindings,
  parseJsonLenient, parseObservationMeasure, parseValidIsoDate, resolveAcyclicSupersessions,
  resolveTemporalInSlice, resolveWitnessedEqualityProposals, type StagedProposal
} from "./qa-proposal-grounding.js";
import { asPublicRecord } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import type { CandidateSpanMenuEntry, UnopenedDirectoryMenuEntry } from "./qa-span-menu.js";

export { normalizeCanonicalEntitySlug, parseJsonLenient, parseValidIsoDate };

export const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_OBSERVATION_PROPOSALS = 24;
const MAX_PARSE_OBSERVATIONS = 32;
const MAX_DIRECTORY_LABELS = 4;
const MAX_FOLLOWUP_QUERIES = 2;
const DIRECTORY_REF_RE = /^D\d{2,4}$/u;

const PROPOSAL_GROUNDING_SYSTEM = [
  "Select unopened directory refs [D01..Dm], optional followup_queries, and candidate span observations over [C01..Ck] for Question.",
  "Return ONE JSON object only:",
  '{"directory_refs":[string],"followup_queries":[string],"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","actor":string,"entity_slug":string,"state_key":string,"bindings":{string:string},"event_start_date":"YYYY-MM-DD","event_end_date":"YYYY-MM-DD","time_quote":string,"weekday":string,"weekdays":[string],"recurrence_slot":string,"measure":{"value":number,"unit":string,"kind":"extensive"|"intensive","state_key":string}|null,"value_quote":string,"state_value":string,"goal_ids":[string],"supersedes_ref":string,"same_as_ref":string}]}',
  "1. directory_refs: Pick 1..4 D<m> refs from Unopened directory lines with concrete instances, items, events, or status clues not yet in Candidate spans ([] only when none apply).",
  "2. followup_queries: Emit 0..2 concise <=8-word queries (distinct from prior queries, or []) ONLY when Candidate spans expose an unresolved intermediate referent, work, organization, event, or alias.",
  "3. observations: Up to 24 entries (emit separate entries for the same ref if it states multiple items/people/weekdays, or use weekdays). Set subject_match='false' whenever a fact belongs to another speaker/person; set category_match='true' when the span attests a qualifying item, state, or Premise goal endpoint ('false' if unrelated, 'unknown' if ambiguous). Use actor for the acting person/holder, entity_slug for the referenced object/place/event, state_key for intensive attributes, and bindings for named Premise goal variables.",
  "4. Temporal, numeric, & relation grounding: Emit event_start_date, event_end_date, and verbatim proper-substring time_quote ONLY when the span (or an adjacent span in the same slice) states a date or relative period (omit all three when undated). Emit measure + verbatim value_quote ONLY for explicit numeric literals. When [Premise goals] specifies join_vars, output_vars, or required_bindings, set goal_ids AND populate matching keys in bindings (or actor / entity_slug / state_key). Set supersedes_ref 'C<j>'/'P<k>' when updating an earlier value, and same_as_ref 'C<j>'/'P<k>' when two spans refer to the same entity/event."
].join("\n");

export interface BuiltTaskEvidenceProposals {
  readonly request: CallerTaskEvidenceRequest;
  readonly status: "ok" | "empty" | "fallback";
  readonly count: number;
  readonly directoryRefs: readonly string[];
  readonly followupQueries: readonly string[];
}

function parseObservationProposals(
  rawList: unknown, menu: readonly CandidateSpanMenuEntry[], byRef: ReadonlyMap<string, CandidateSpanMenuEntry>,
  identitySort?: ObservationIdentitySort, premiseGoals?: readonly PremiseGoal[], priorProposals?: readonly CallerObservationProposal[]
): { readonly proposals: CallerObservationProposal[]; readonly equalityProposals: CallerEqualityEdgeProposal[] } {
  const isWeekdaySort = identitySort?.kind === "recurrence_slot" && identitySort.projection === "weekday";
  const goalById = new Map((premiseGoals ?? []).map((g) => [g.goal_id, g]));
  const hasReferentJoin = (premiseGoals ?? []).some((g) => g.join_vars?.includes("referent") === true);
  const indexBySpanId = new Map(menu.map((m, idx) => [m.spanId, idx]));
  const staged: StagedProposal[] = [], refIndices = new Map<string, number[]>(), seenOperands = new Set<string>();
  for (const rawObs of Array.isArray(rawList) ? rawList.slice(0, MAX_PARSE_OBSERVATIONS) : []) {
    if (staged.length >= MAX_OBSERVATION_PROPOSALS) break;
    const obs = asPublicRecord(rawObs);
    const ref = typeof obs?.ref === "string" ? obs.ref.trim().toUpperCase() : "";
    const target = byRef.get(ref);
    if (target === undefined) continue;
    const subj = obs?.subject_match === "true" || obs?.subject_match === "false" || obs?.subject_match === "unknown" ? obs.subject_match : "unknown";
    const cat = obs?.category_match === "true" || obs?.category_match === "false" || obs?.category_match === "unknown" ? obs.category_match : "unknown";
    const real = obs?.realization_state === "realized_current" || obs?.realization_state === "realized_historical" ||
      obs?.realization_state === "planned_or_hypothetical" || obs?.realization_state === "unknown"
      ? obs.realization_state : "unknown";
    const slug = normalizeCanonicalEntitySlug(obs?.entity_slug);
    const actor = normalizeCanonicalEntitySlug(obs?.actor);
    const topStateKey = normalizeCanonicalEntitySlug(obs?.state_key);
    const recurrenceSlot = normalizeCanonicalEntitySlug(obs?.recurrence_slot);
    const customBindings = parseCustomObservationBindings(obs?.bindings);
    const rawState = typeof obs?.state_value === "string" ? obs.state_value.trim() : "";
    const stateValue = rawState.length > 0 && rawState.length <= 256 ? rawState : undefined;
    const goalIds = goalById.size === 0 || !Array.isArray(obs?.goal_ids) ? []
      : [...new Set(obs.goal_ids.filter((g): g is string => typeof g === "string" && goalById.has(g.trim())).map((g) => g.trim()))].slice(0, 16);
    const citedGoals = goalIds.map((id) => goalById.get(id)).filter((g): g is PremiseGoal => g !== undefined);

    const spanTokens = extractSpanNumericTokens(target.text);
    const hasEventBounds = obs?.event_start_date !== undefined || obs?.event_end_date !== undefined;
    const legacyDate = hasEventBounds ? undefined : parseValidIsoDate(obs?.effective_date);
    const startDate = hasEventBounds ? parseValidIsoDate(obs?.event_start_date) : legacyDate;
    const endDate = hasEventBounds ? parseValidIsoDate(obs?.event_end_date) : legacyDate;
    const rawTimeQuote = typeof obs?.time_quote === "string" ? obs.time_quote.trim() : "";
    const timeCitation = startDate !== undefined && endDate !== undefined && startDate <= endDate
      ? resolveTemporalInSlice(target, indexBySpanId.get(target.spanId) ?? 0, spanTokens, rawTimeQuote, menu)
      : undefined;
    const temporalReading = timeCitation !== undefined && startDate !== undefined && endDate !== undefined
      ? { kind: "interval" as const, start_iso: `${startDate}T00:00:00.000Z`, end_iso: `${endDate}T23:59:59.999Z`, time_span_id: timeCitation.timeSpanId, caller_time_quote: timeCitation.callerTimeQuote }
      : { kind: "undated" as const };

    let measure = parseObservationMeasure(obs?.measure);
    const rawValueQuote = typeof obs?.value_quote === "string" ? obs.value_quote.trim() : "";
    let valueQuote: string | undefined;
    if (measure !== undefined) {
      if (rawValueQuote.length > 0) {
        const candidateQuote = findMatchingNumericQuote(target.text, rawValueQuote, spanTokens, measure.value);
        if (candidateQuote !== undefined) {
          valueQuote = candidateQuote;
        } else {
          measure = undefined;
        }
      } else {
        const matchedSpanTok = spanTokens.find((t) => exactNumericMatch(t.value, measure!.value));
        if (matchedSpanTok !== undefined) valueQuote = target.text.slice(matchedSpanTok.start, matchedSpanTok.end);
        else measure = undefined;
      }
    }

    const effectiveStateKey = topStateKey ?? measure?.state_key;
    const multiWeekdays = Array.isArray(obs?.weekdays) ? [...new Set(obs.weekdays.map(normalizeIsoWeekday).filter((w): w is string => w !== undefined))] : [];
    const singleWeekday = normalizeIsoWeekday(obs?.weekday);
    const weekdaySlots: Array<string | undefined> = multiWeekdays.length > 0 ? multiWeekdays : [singleWeekday];
    const supRef = typeof obs?.supersedes_ref === "string" ? obs.supersedes_ref.trim().toUpperCase()
      : typeof obs?.supersedes_observation_id === "string" ? obs.supersedes_observation_id.trim() : "";
    const sameAsRef = typeof obs?.same_as_ref === "string" ? obs.same_as_ref.trim().toUpperCase() : "";

    for (const weekday of weekdaySlots) {
      if (staged.length >= MAX_OBSERVATION_PROPOSALS) break;
      const bindings = buildSortAlignedBindings(
        identitySort, slug, actor, weekday, recurrenceSlot, effectiveStateKey, hasReferentJoin, customBindings, citedGoals
      );
      const canonicalKey = slug ?? (isWeekdaySort ? bindings.weekday : undefined);
      const operandKey = canonicalJson([
        ref, subj, cat, real, actor ?? "", canonicalKey ?? "", weekday ?? "", recurrenceSlot ?? "", effectiveStateKey ?? "", stateValue ?? "",
        temporalReading.kind === "interval" ? `${temporalReading.start_iso}..${temporalReading.end_iso}` : "",
        measure === undefined ? null : [measure.value, measure.unit, measure.kind, measure.basis ?? "", measure.state_key ?? ""],
        goalIds,
        bindings
      ]);
      if (seenOperands.has(operandKey)) continue;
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
      staged.push({ proposal: cand.data, rawSupersedesRef: supRef, rawSameAsRef: sameAsRef });
    }
  }
  const proposals = resolveAcyclicSupersessions(staged, refIndices, priorProposals);
  const equalityProposals = resolveWitnessedEqualityProposals(staged, proposals, refIndices, priorProposals);
  return { proposals, equalityProposals };
}

function mergeWithIdMaps(first: readonly CallerObservationProposal[], second: readonly CallerObservationProposal[]) {
  const isQualifying = (p: CallerObservationProposal): boolean => p.subject_match !== "false" && p.category_match !== "false";
  const tagged = [...first.map((p) => ({ batch: 0 as const, p })), ...second.map((p) => ({ batch: 1 as const, p }))];
  const selected = tagged.length <= MAX_OBSERVATION_PROPOSALS ? tagged
    : [...tagged.filter((x) => isQualifying(x.p)), ...tagged.filter((x) => !isQualifying(x.p))].slice(0, MAX_OBSERVATION_PROPOSALS);
  const firstIdMap = new Map<string, string>(), secondIdMap = new Map<string, string>();
  selected.forEach((item, idx) => {
    const nextId = `prop-${idx + 1}`;
    (item.batch === 0 ? firstIdMap : secondIdMap).set(item.p.observation_id, nextId);
  });
  const secondAllIds = new Set(second.map((p) => p.observation_id));
  const remapId = (batch: 0 | 1, rawId: string | undefined): string | undefined => {
    if (rawId === undefined) return undefined;
    if (batch === 0) return firstIdMap.get(rawId);
    if (rawId.startsWith("prior:")) return firstIdMap.get(rawId.slice(6));
    return secondAllIds.has(rawId) ? secondIdMap.get(rawId) : firstIdMap.get(rawId);
  };
  const proposals: CallerObservationProposal[] = selected.map(({ batch, p }) => {
    const { supersedes_observation_id: rawSup, ...rest } = p;
    const remappedSup = remapId(batch, rawSup);
    return {
      ...rest,
      observation_id: (batch === 0 ? firstIdMap : secondIdMap).get(p.observation_id)!,
      ...(remappedSup === undefined ? {} : { supersedes_observation_id: remappedSup })
    };
  });
  return { proposals, remapId };
}

/** Merges primary and incremental Call-2 observation proposals up to 24, prioritizing qualifying witnesses on overflow. */
export function mergeObservationProposals(
  first: readonly CallerObservationProposal[], second: readonly CallerObservationProposal[]
): CallerObservationProposal[] {
  return mergeWithIdMaps(first, second).proposals;
}

/** Merges Call-2a and Call-2b observation and equality proposals into a single validated CallerTaskEvidenceRequest. */
export function mergeTaskEvidenceRequests(
  firstReq: CallerTaskEvidenceRequest, secondReq: CallerTaskEvidenceRequest
): CallerTaskEvidenceRequest {
  const { proposals, remapId } = mergeWithIdMaps(firstReq.observation_proposals ?? [], secondReq.observation_proposals ?? []);
  const equalityEdges: CallerEqualityEdgeProposal[] = [], seenPairs = new Set<string>();
  const taggedEdges = [
    ...(firstReq.equality_proposals ?? []).map((e) => ({ batch: 0 as const, e })),
    ...(secondReq.equality_proposals ?? []).map((e) => ({ batch: 1 as const, e }))
  ];
  for (const { batch, e } of taggedEdges) {
    const left = remapId(batch, e.left_observation_id), right = remapId(batch, e.right_observation_id);
    if (left === undefined || right === undefined || left === right) continue;
    const pairKey = left < right ? `${left}\0${right}` : `${right}\0${left}`;
    if (seenPairs.has(pairKey)) continue;
    seenPairs.add(pairKey);
    equalityEdges.push({ ...e, edge_id: `eq-${equalityEdges.length + 1}`, left_observation_id: left, right_observation_id: right });
  }
  const { observation_proposals: _o, equality_proposals: _e, ...baseReq } = firstReq;
  return CallerTaskEvidenceRequestSchema.parse({
    ...baseReq,
    ...(proposals.length === 0 ? {} : { observation_proposals: proposals }),
    ...(equalityEdges.length === 0 ? {} : { equality_proposals: equalityEdges })
  });
}

function formatPremiseGoalPromptLine(goal: PremiseGoal, description: string | undefined): string {
  const parts = [`${goal.goal_id}: ${description ?? goal.predicate ?? goal.goal_id}`];
  if (goal.endpoint_order !== undefined) parts.push(`endpoint_order=${goal.endpoint_order}`);
  if (goal.join_vars !== undefined && goal.join_vars.length > 0) parts.push(`join_vars=[${goal.join_vars.join(",")}]`);
  if (goal.output_vars !== undefined && goal.output_vars.length > 0) parts.push(`output_vars=[${goal.output_vars.join(",")}]`);
  if (goal.required_bindings !== undefined && Object.keys(goal.required_bindings).length > 0) {
    parts.push(`required_bindings=${JSON.stringify(goal.required_bindings)}`);
  }
  return parts.join(" | ");
}

/** Builds grounded observation + equality proposals plus directory/followup selections via 1 bounded call. */
export async function buildTaskEvidenceProposals(input: Readonly<{
  question: string; questionDate: string; objective: TaskObjective; identitySort?: ObservationIdentitySort;
  subjectRequirement?: "any" | "attributed_match"; allowedRealizationStates?: readonly RealizationState[];
  temporalRequirement?: TaskTemporalRequirement; premiseGoals?: readonly PremiseGoal[]; premiseDescriptions?: readonly string[];
  priorQueries: readonly string[]; priorProposals?: readonly CallerObservationProposal[]; receiptGaps?: string;
  menu: readonly CandidateSpanMenuEntry[]; dirMenu: readonly UnopenedDirectoryMenuEntry[]; chat: QaChatFn;
}>): Promise<BuiltTaskEvidenceProposals> {
  const baseContract = {
    objective: input.objective,
    ...(input.identitySort === undefined ? {} : { identity_sort: input.identitySort }),
    ...(input.subjectRequirement === undefined ? {} : { subject_requirement: input.subjectRequirement }),
    ...(input.temporalRequirement === undefined ? {} : { temporal_requirement: input.temporalRequirement }),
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
    ? `\n\n[Premise goals]\n${input.premiseGoals.map((g, i) => formatPremiseGoalPromptLine(g, input.premiseDescriptions?.[i])).join("\n")}` : "";
  const priorSection = input.priorProposals !== undefined && input.priorProposals.length > 0
    ? `\n\n[Prior observations]\n${input.priorProposals.slice(0, 16).map((p, i) => {
      const sk = observationStateKey(p);
      const val = p.state_value ?? (p.measure !== undefined ? `${p.measure.value} ${p.measure.unit}` : "");
      return `P${String(i + 1).padStart(2, "0")} | key=${p.canonical_key ?? ""}${sk ? ` | state_key=${sk}` : ""}${p.bindings?.actor ? ` | actor=${p.bindings.actor}` : ""}${val ? ` | val=${val}` : ""}`;
    }).join("\n")}` : "";
  const gapsSection = input.receiptGaps !== undefined && input.receiptGaps.length > 0 ? `\n\n${input.receiptGaps}` : "";
  const dirSection = input.dirMenu.length > 0
    ? `\n\nUnopened directory lines:\n${input.dirMenu.map((d) => `[${d.ref}${d.date ? ` | date=${d.date}` : ""}] ${d.line.replace(/\s+/gu, " ").trim().slice(0, 200)}`).join("\n")}` : "";
  try {
    const raw = await input.chat(PROPOSAL_GROUNDING_SYSTEM, `Current date: ${input.questionDate}\nQuestion: ${input.question}\n\nCandidate spans:\n${menuText}${goalsSection}${priorSection}${gapsSection}${dirSection}`);
    const parsed = parseJsonLenient(raw);
    if (parsed === undefined || (!Array.isArray(parsed.observations) && !Array.isArray(parsed.directory_refs) && !Array.isArray(parsed.followup_queries))) {
      return fallback("fallback");
    }
    const { proposals, equalityProposals } = parseObservationProposals(parsed.observations, input.menu, byRef, input.identitySort, input.premiseGoals, input.priorProposals);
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
        ...(proposals.length === 0 ? {} : { observation_proposals: proposals }),
        ...(equalityProposals.length === 0 ? {} : { equality_proposals: equalityProposals })
      }),
      status: proposals.length > 0 ? "ok" : "empty", count: proposals.length, directoryRefs, followupQueries
    };
  } catch { return fallback("fallback"); }
}
