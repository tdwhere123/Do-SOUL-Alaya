import { exactNumericMatch, extractCompleteNumericTokens, findMatchingNumericQuoteText } from "@do-soul/alaya-core";
import {
  CallerObservationProposalSchema, CallerTaskEvidenceRequestSchema, canonicalJson,
  type BridgeRecallHint, type CallerDifferenceEdgeProposal, type CallerEqualityEdgeProposal, type CallerObservationProposal, type CallerTaskEvidenceRequest,
  type ObservationIdentitySort, type PremiseGoal, type RealizationState,
  type TaskObjective, type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import {
  buildSortAlignedBindings, normalizeBindingValueForKey, normalizeCanonicalEntitySlug, normalizeIsoWeekday, observationStateKey,
  parseJsonLenient, parseObservationMeasure, parseValidIsoDate, resolveAcyclicSupersessions,
  resolveTemporalInSlice, resolveWitnessedDifferenceProposals, resolveWitnessedEqualityProposals, type StagedProposal
} from "./qa-proposal-grounding.js";
import { asPublicRecord } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import type { CandidateSpanMenuEntry } from "./qa-span-menu.js";
import { collectVerifiedExcerpts, type QaVerifiedExcerpt } from "./qa-verbatim-excerpts.js";
export { normalizeCanonicalEntitySlug, parseJsonLenient, parseValidIsoDate };
export const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 9;
export const TASK_EVIDENCE_MAX_DELIVERY_BYTES = 36_864;
const MAX_OBSERVATION_PROPOSALS = 24;
const MAX_PARSE_OBSERVATIONS = 32;
const PROPOSAL_GROUNDING_SYSTEM = [
  "Ground candidate span observations over [C01..Ck] for Question.",
  "Return ONE JSON object only:",
  '{"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","actor":string,"holder":string,"item_class":string,"entity_slug":string,"state_key":string,"bindings":{string:string},"event_start_date":"YYYY-MM-DD","event_end_date":"YYYY-MM-DD","time_quote":string,"weekday":string,"weekdays":[string],"recurrence_slot":string,"measure":{"value":number,"unit":string,"kind":"extensive"|"intensive","state_key":string}|null,"value_quote":string,"state_value":string,"referent_resolution":"concrete"|"collective_or_deictic","goal_ids":[string],"supersedes_ref":string,"same_as_ref":string}],"differences":[{"left_ref":"C01","right_ref":"C02","support":[{"ref":"C03","quote":string}]}]}',
  'The object may also include "evidence_notes":[{"ref":"C01","quote":string,"stance":"supports"|"contradicts"|"hypothetical"|"other_person"|"uncertain","speaker":string,"note":string}].',
  "1. observations: Up to 24 entries. For lists, sets, and counts, inspect every candidate span and capture ALL distinct qualifying items, including later or less salient items. Emit separate entries when one span states multiple items or people, and include every stated weekday. Mark unstarted suggestions, intentions, and possibilities as planned_or_hypothetical and cite them with stance=hypothetical. Set subject_match='false' when the fact belongs to someone outside the person or holder set asked about; set category_match='true' when the span attests a qualifying item, state, or Premise goal endpoint ('false' if unrelated, 'unknown' if ambiguous). Use actor for the acting person, holder for who explicitly holds the item or mutable state, ALWAYS populate item_class with a concise domain noun phrase grounded in the span/question, entity_slug for the referenced object/place/event, state_key for intensive attributes, bindings for named Premise goal variables, and referent_resolution='collective_or_deictic' when individual referents are not named.",
  "2. Temporal, numeric, & relation grounding: Emit event_start_date, event_end_date, and verbatim proper-substring time_quote ONLY when the span (or an adjacent span in the same slice) states a date or relative period (omit all three when undated). Emit measure + verbatim value_quote ONLY for explicit numeric literals. Cite applicable goal_ids. For each named role in join_vars, output_vars or required_bindings (including referent/holder), give its value only when the source supports that role; leave unknown roles absent. An adjacent turn label is navigation context and cannot serve as a quote or supply a missing premise. Set supersedes_ref 'C<j>'/'P<k>' when updating an earlier value for the same holder & state_key, and same_as_ref 'C<j>'/'P<k>' when two spans refer to the same entity/event.",
  "3. differences: For two observations with distinct referents explicitly attested by the sources, give their unambiguous C or prior P refs and 1..4 supporting C refs with verbatim quotes that attest the distinction. Different handles or names and missing same_as_ref alone do not attest distinctness. Otherwise return [].",
  "4. evidence_notes: Up to 12 short exact quotes. Cover distinct answer items, contradictions, and important qualifications, including approximations. Copy each quote verbatim from its referenced span and keep uncertainty and hypothetical language intact. Use an empty string for unknown speaker or unnecessary note."
].join("\n");
export interface BuiltTaskEvidenceProposals {
  readonly request: CallerTaskEvidenceRequest;
  readonly status: "ok" | "empty" | "fallback";
  readonly count: number;
  readonly verifiedExcerpts: readonly QaVerifiedExcerpt[];
}
function parseObservationProposals(
  rawList: unknown, menu: readonly CandidateSpanMenuEntry[], byRef: ReadonlyMap<string, CandidateSpanMenuEntry>,
  identitySort?: ObservationIdentitySort, premiseGoals?: readonly PremiseGoal[], priorProposals?: readonly CallerObservationProposal[]
): { readonly proposals: CallerObservationProposal[]; readonly equalityProposals: CallerEqualityEdgeProposal[]; readonly refIndices: ReadonlyMap<string, readonly number[]> } {
  const isWeekdaySort = identitySort?.kind === "recurrence_slot" && identitySort.projection === "weekday";
  const knownGoalIds = new Set((premiseGoals ?? []).map((g) => g.goal_id));
  const premiseGoalCount = premiseGoals?.length ?? 0;
  const indexBySpanId = new Map(menu.map((m, idx) => [m.spanId, idx]));
  const staged: StagedProposal[] = [], refIndices = new Map<string, number[]>(), seenOperands = new Set<string>();
  for (const rawObs of Array.isArray(rawList) ? rawList.slice(0, MAX_PARSE_OBSERVATIONS) : []) {
    if (staged.length >= MAX_OBSERVATION_PROPOSALS) break;
    const obs = asPublicRecord(rawObs);
    const ref = typeof obs?.ref === "string" ? obs.ref.trim().toUpperCase() : "";
    const target = byRef.get(ref);
    if (target === undefined) continue;
    let subj: "true" | "false" | "unknown" = obs?.subject_match === "true" || obs?.subject_match === "false" || obs?.subject_match === "unknown" ? obs.subject_match : "unknown";
    const cat = obs?.category_match === "true" || obs?.category_match === "false" || obs?.category_match === "unknown" ? obs.category_match : "unknown";
    const real = obs?.realization_state === "realized_current" || obs?.realization_state === "realized_historical" ||
      obs?.realization_state === "planned_or_hypothetical" || obs?.realization_state === "unknown"
      ? obs.realization_state : "unknown";
    const slug = normalizeCanonicalEntitySlug(obs?.entity_slug);
    const entity = slug === undefined ? undefined : normalizeBindingValueForKey("entity", obs?.entity_slug);
    const actor = normalizeBindingValueForKey("actor", obs?.actor);
    const holder = normalizeBindingValueForKey("holder", obs?.holder);
    const itemClass = normalizeBindingValueForKey("item_class", obs?.item_class);
    const topStateKey = normalizeBindingValueForKey("state_key", obs?.state_key);
    const recurrenceSlot = normalizeBindingValueForKey("recurrence_slot", obs?.recurrence_slot);
    const rawState = typeof obs?.state_value === "string" ? obs.state_value.trim() : "";
    const stateValue = rawState.length > 0 && rawState.length <= 256 ? rawState : undefined;
    const goalIds = !Array.isArray(obs?.goal_ids) ? []
      : [...new Set(obs.goal_ids.flatMap((g) => {
        if (typeof g !== "string") return [];
        const trimmed = g.trim();
        if (knownGoalIds.has(trimmed)) return [trimmed];
        const m = /^g(\d+)$/iu.exec(trimmed);
        const n = m === null ? 0 : Number(m[1]);
        return n >= 1 && n <= premiseGoalCount ? [trimmed] : [];
      }))].slice(0, 16);
    const spanTokens = extractCompleteNumericTokens(target.text);
    const hasEventBounds = obs?.event_start_date !== undefined || obs?.event_end_date !== undefined;
    const legacyDate = hasEventBounds ? undefined : parseValidIsoDate(obs?.effective_date);
    const startDate = hasEventBounds ? parseValidIsoDate(obs?.event_start_date) : legacyDate;
    const endDate = hasEventBounds ? parseValidIsoDate(obs?.event_end_date) : legacyDate;
    const rawTimeQuote = typeof obs?.time_quote === "string" ? obs.time_quote.trim() : "";
    const timeCitation = startDate !== undefined && endDate !== undefined && startDate <= endDate
      ? resolveTemporalInSlice(target, indexBySpanId.get(target.spanId) ?? 0, rawTimeQuote, menu)
      : undefined;
    const temporalReading = timeCitation !== undefined && startDate !== undefined && endDate !== undefined
      ? { kind: "interval" as const, start_iso: `${startDate}T00:00:00.000Z`, end_iso: `${endDate}T23:59:59.999Z`, time_span_id: timeCitation.timeSpanId, caller_time_quote: timeCitation.callerTimeQuote }
      : { kind: "undated" as const };
    let measure = parseObservationMeasure(obs?.measure);
    const rawValueQuote = typeof obs?.value_quote === "string" ? obs.value_quote.trim() : "";
    let valueQuote: string | undefined;
    if (measure !== undefined) {
      const quoted = rawValueQuote.length > 0 ? findMatchingNumericQuoteText(target.text, rawValueQuote, measure.value) : undefined;
      if (quoted !== undefined) valueQuote = quoted;
      else {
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
    const referentResolution = obs?.referent_resolution === "concrete" || obs?.referent_resolution === "collective_or_deictic"
      ? obs.referent_resolution : undefined;
    for (const weekday of weekdaySlots) {
      if (staged.length >= MAX_OBSERVATION_PROPOSALS) break;
      const bindingFields = buildSortAlignedBindings(
        identitySort, entity, actor, weekday, recurrenceSlot, effectiveStateKey, obs?.bindings, { holder, itemClass }
      );
      const canonicalKey = identitySort?.kind === "holder_item_class" ? bindingFields.bindings?.item_class
        : isWeekdaySort ? bindingFields.bindings?.weekday : slug;
      const operandKey = canonicalJson([
        ref, subj, cat, real, actor ?? "", holder ?? "", canonicalKey ?? "", weekday ?? "", recurrenceSlot ?? "", effectiveStateKey ?? "", stateValue ?? "",
        referentResolution ?? "", supRef, sameAsRef,
        temporalReading.kind === "interval" ? `${temporalReading.start_iso}..${temporalReading.end_iso}` : "",
        measure === undefined ? null : [measure.value, measure.unit, measure.kind, measure.basis ?? "", measure.state_key ?? ""],
        goalIds,
        bindingFields
      ]);
      if (seenOperands.has(operandKey)) continue;
      const cand = CallerObservationProposalSchema.safeParse({
        observation_id: `prop-${staged.length + 1}`, mention_span_id: target.spanId,
        exposure_start_byte: target.startByte, exposure_end_byte: target.endByte,
        ...(target.deliveryId !== undefined && target.label !== undefined ? { delivery_id: target.deliveryId, label: target.label } : { source_target: target.sourceTarget }),
        ...(valueQuote === undefined ? {} : { value_quote: valueQuote }),
        subject_match: subj, category_match: cat, realization_state: real, temporal_reading: temporalReading,
        ...(canonicalKey === undefined ? {} : { canonical_key: canonicalKey }),
        ...bindingFields,
        ...(goalIds.length === 0 ? {} : { goal_ids: goalIds }),
        ...(measure === undefined ? {} : { measure }),
        ...(stateValue === undefined ? {} : { state_value: stateValue }),
        ...(referentResolution === undefined ? {} : { referent_resolution: referentResolution })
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
  return { proposals, equalityProposals, refIndices };
}
function mergeWithIdMaps(first: readonly CallerObservationProposal[], second: readonly CallerObservationProposal[]) {
  const selected = [...first.map((p) => ({ batch: 0 as const, p })), ...second.map((p) => ({ batch: 1 as const, p }))];
  const firstIdMap = new Map<string, string>(), secondIdMap = new Map<string, string>();
  selected.forEach((item, idx) => {
    const nextId = `prop-${idx + 1}`;
    (item.batch === 0 ? firstIdMap : secondIdMap).set(item.p.observation_id, nextId);
  });
  const remapId = (batch: 0 | 1, rawId: string | undefined): string | undefined => {
    if (rawId === undefined) return undefined;
    if (batch === 0) return firstIdMap.get(rawId);
    if (rawId.startsWith("prior:")) return firstIdMap.get(rawId.slice(6));
    return secondIdMap.get(rawId) ?? firstIdMap.get(rawId);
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
function mergeEdges<T extends CallerEqualityEdgeProposal | CallerDifferenceEdgeProposal>(
  first: readonly T[] = [], second: readonly T[] = [], prefix: string,
  remapId: (batch: 0 | 1, rawId: string) => string | undefined
): T[] {
  const merged: T[] = [], seen = new Set<string>();
  for (const batch of [0, 1] as const) {
    for (const edge of batch === 0 ? first : second) {
      const left = remapId(batch, edge.left_observation_id), right = remapId(batch, edge.right_observation_id);
      if (left === undefined || right === undefined || left === right) continue;
      const { edge_id: _id, left_observation_id: _l, right_observation_id: _r, ...evidence } = edge;
      const key = canonicalJson([[left, right].sort(), evidence]);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ ...edge, left_observation_id: left, right_observation_id: right, edge_id: `${prefix}-${merged.length + 1}` });
    }
  }
  return merged;
}
/** Each grounding call is bounded independently. Core selects from both rounds together. */
export function mergeTaskEvidenceRequests(
  firstReq: CallerTaskEvidenceRequest, secondReq: CallerTaskEvidenceRequest
): CallerTaskEvidenceRequest {
  const { proposals, remapId } = mergeWithIdMaps(firstReq.observation_proposals ?? [], secondReq.observation_proposals ?? []);
  const equalityEdges = mergeEdges(firstReq.equality_proposals, secondReq.equality_proposals, "eq", remapId);
  const differenceEdges = mergeEdges(firstReq.difference_proposals, secondReq.difference_proposals, "diff", remapId);
  const { observation_proposals: _o, equality_proposals: _e, difference_proposals: _d, ...baseReq } = firstReq;
  return CallerTaskEvidenceRequestSchema.parse({
    ...baseReq,
    ...(proposals.length === 0 ? {} : { observation_proposals: proposals }),
    ...(equalityEdges.length === 0 ? {} : { equality_proposals: equalityEdges }),
    ...(differenceEdges.length === 0 ? {} : { difference_proposals: differenceEdges })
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
type TaskEvidenceContractOptions = Readonly<{
  objective: TaskObjective; identitySort?: ObservationIdentitySort;
  subjectRequirement?: "any" | "attributed_match"; targetSubject?: string; allowedRealizationStates?: readonly RealizationState[];
  temporalRequirement?: TaskTemporalRequirement; premiseGoals?: readonly PremiseGoal[];
  bridgeHints?: readonly BridgeRecallHint[]; maxObservationSteps?: number;
}>;
export function buildTaskEvidenceContractRequest(input: TaskEvidenceContractOptions): CallerTaskEvidenceRequest {
  return CallerTaskEvidenceRequestSchema.parse({
    mode: "select",
    max_observation_steps: input.maxObservationSteps ?? MAX_TASK_EVIDENCE_OBSERVATION_STEPS,
    max_delivery_bytes: TASK_EVIDENCE_MAX_DELIVERY_BYTES,
    ...(input.bridgeHints !== undefined && input.bridgeHints.length > 0 ? { bridge_hints: input.bridgeHints } : {}),
    contract: {
      objective: input.objective,
      ...(input.identitySort === undefined ? {} : { identity_sort: input.identitySort }),
      ...(input.subjectRequirement === undefined ? {} : { subject_requirement: input.subjectRequirement }),
      ...(input.targetSubject === undefined ? {} : { target_subject: input.targetSubject }),
      temporal_requirement: input.temporalRequirement ?? { kind: "any" },
      ...(input.allowedRealizationStates === undefined ? {} : { allowed_realization_states: input.allowedRealizationStates }),
      ...(input.premiseGoals === undefined || input.premiseGoals.length === 0 ? {} : { premise_goals: input.premiseGoals })
    }
  });
}
/** Builds source-bound observation and relation proposals in one bounded grounding call. */
export async function buildTaskEvidenceProposals(input: TaskEvidenceContractOptions & Readonly<{
  question: string; questionDate: string; premiseDescriptions?: readonly string[];
  priorProposals?: readonly CallerObservationProposal[]; receiptGaps?: string;
  menu: readonly CandidateSpanMenuEntry[]; chat: QaChatFn;
}>): Promise<BuiltTaskEvidenceProposals> {
  const baseRequest = buildTaskEvidenceContractRequest(input);
  const fallback = (status: "empty" | "fallback"): BuiltTaskEvidenceProposals => ({
    request: baseRequest, status, count: 0, verifiedExcerpts: []
  });
  if (input.menu.length === 0) return fallback("empty");
  const byRef = new Map(input.menu.map((m) => [m.ref, m]));
  const menuText = input.menu.map((m) => {
    const rec = m.recordedAt ? ` | recorded=${formatIsoWithUtcWeekday(m.recordedAt) ?? m.recordedAt}` : "";
    const sp = m.speaker ? ` | speaker=${m.speaker}` : "";
    const adjacent = m.adjacentContext === undefined ? "" : ` | ${m.adjacentContext.relation} relative to ${JSON.stringify(m.adjacentContext.anchorText.replace(/\s+/gu, " "))}`;
    return `[${m.ref}${rec}${sp}] ${JSON.stringify(m.text)}${adjacent}`;
  }).join("\n");
  const holdersSection = input.identitySort?.kind === "holder_item_class"
    ? `\n\nRequired holders: ${JSON.stringify(input.identitySort.holders)}` : "";
  const goalsSection = input.premiseGoals !== undefined && input.premiseGoals.length > 0
    ? `\n\n[Premise goals]\n${input.premiseGoals.map((g, i) => formatPremiseGoalPromptLine(g, input.premiseDescriptions?.[i])).join("\n")}` : "";
  const priorSection = input.priorProposals !== undefined && input.priorProposals.length > 0
    ? `\n\n[Prior observations]\n${input.priorProposals.map((p, i) => {
      const sk = observationStateKey(p);
      const val = p.state_value ?? (p.measure !== undefined ? `${p.measure.value} ${p.measure.unit}` : "");
      return `P${String(i + 1).padStart(2, "0")} | key=${p.canonical_key ?? ""}${sk ? ` | state_key=${sk}` : ""}${p.bindings?.holder ? ` | holder=${p.bindings.holder}` : ""}${p.bindings?.actor ? ` | actor=${p.bindings.actor}` : ""}${val ? ` | val=${val}` : ""}`;
    }).join("\n")}` : "";
  const gapsSection = input.receiptGaps !== undefined && input.receiptGaps.length > 0 ? `\n\n${input.receiptGaps}` : "";
  try {
    const raw = await input.chat(PROPOSAL_GROUNDING_SYSTEM, `Current date: ${input.questionDate}\nQuestion: ${input.question}${holdersSection}\n\nCandidate spans:\n${menuText}${goalsSection}${priorSection}${gapsSection}\n\nObjective: ${input.objective.kind}`);
    const parsed = parseJsonLenient(raw);
    if (parsed === undefined || ![parsed.observations, parsed.differences, parsed.evidence_notes].some(Array.isArray)) {
      return fallback("fallback");
    }
    const { proposals, equalityProposals, refIndices } = parseObservationProposals(parsed.observations, input.menu, byRef, input.identitySort, input.premiseGoals, input.priorProposals);
    const differenceProposals = resolveWitnessedDifferenceProposals(parsed.differences, proposals, refIndices, byRef, input.priorProposals);
    return {
      request: CallerTaskEvidenceRequestSchema.parse({
        ...baseRequest,
        ...(proposals.length === 0 ? {} : { observation_proposals: proposals }),
        ...(equalityProposals.length === 0 ? {} : { equality_proposals: equalityProposals }),
        ...(differenceProposals.length === 0 ? {} : { difference_proposals: differenceProposals })
      }),
      status: proposals.length > 0 || differenceProposals.length > 0 ? "ok" : "empty", count: proposals.length,
      verifiedExcerpts: collectVerifiedExcerpts(parsed.evidence_notes, byRef, proposals, refIndices)
    };
  } catch { return fallback("fallback"); }
}
