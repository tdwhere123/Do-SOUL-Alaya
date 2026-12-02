import {
  CallerObservationProposalSchema, CallerTaskEvidenceRequestSchema, canonicalJson,
  type CallerDifferenceEdgeProposal, type CallerEqualityEdgeProposal, type CallerObservationProposal, type CallerTaskEvidenceRequest,
  type ObservationIdentitySort, type PremiseGoal, type RealizationState,
  type TaskObjective, type TaskTemporalRequirement
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import {
  buildSortAlignedBindings, exactNumericMatch, extractSpanNumericTokens, findMatchingNumericQuote,
  normalizeBindingValueForKey, normalizeCanonicalEntitySlug, normalizeIsoWeekday, observationStateKey,
  parseJsonLenient, parseObservationMeasure, parseValidIsoDate, resolveAcyclicSupersessions,
  resolveTemporalInSlice, resolveWitnessedDifferenceProposals, resolveWitnessedEqualityProposals, type StagedProposal
} from "./qa-proposal-grounding.js";
import { asPublicRecord } from "./qa-public-recall.js";
import { formatIsoWithUtcWeekday } from "./qa-session-passage-pack.js";
import type { CandidateSpanMenuEntry } from "./qa-span-menu.js";

export { normalizeCanonicalEntitySlug, parseJsonLenient, parseValidIsoDate };

export const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_OBSERVATION_PROPOSALS = 24;
const MAX_PARSE_OBSERVATIONS = 32;

const BARE_DEMONSTRATIVE_PLURAL_RE = /^(?:those|these|both|several|some|various|multiple)[-_\s]+[a-z0-9]+s$/iu;
const DEICTIC_MENTION_RE = /\b(?:this|that)\s+(?:one|series|book|game|show|place|recipe|class|event|thing)\b|\bthese\s+(?:little\s+)?(?:guys|ones|critters)\b|\blike\s+this\b/iu;
const GENERIC_DEICTIC_SLUG_TOKENS = new Set(["one", "series", "book", "game", "show", "place", "recipe", "class", "event", "thing", "guys", "ones", "critters", "this", "that", "these", "those"]);
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

export function resolveReferentResolution(raw: unknown, rawSlug: unknown, slug: string | undefined, targetText: string): "concrete" | "collective_or_deictic" | undefined {
  if (raw === "collective_or_deictic" || raw === "concrete") return raw;
  if (typeof rawSlug === "string" && BARE_DEMONSTRATIVE_PLURAL_RE.test(rawSlug.trim())) return "collective_or_deictic";
  if (slug !== undefined && /[a-z0-9]s$/iu.test(slug) && new RegExp(`\\b(?:those|these|both|several|some|various|multiple)\\s+${escapeRegExp(slug.replace(/[-_]/gu, " "))}\\b`, "iu").test(targetText)) {
    return "collective_or_deictic";
  }
  if (BARE_DEMONSTRATIVE_PLURAL_RE.test(targetText.trim().replace(/[.!?]+$/u, ""))) return "collective_or_deictic";
  if (!DEICTIC_MENTION_RE.test(targetText)) return undefined;
  const tokens = (slug ?? "").split(/[-_\s]+/u).filter((t) => t.length > 0);
  return slug === undefined || tokens.every((t) => GENERIC_DEICTIC_SLUG_TOKENS.has(t)) ? "collective_or_deictic" : undefined;
}

const PROPOSAL_GROUNDING_SYSTEM = [
  "Ground candidate span observations over [C01..Ck] for Question.",
  "Return ONE JSON object only:",
  '{"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","actor":string,"holder":string,"item_class":string,"entity_slug":string,"state_key":string,"bindings":{string:string},"event_start_date":"YYYY-MM-DD","event_end_date":"YYYY-MM-DD","time_quote":string,"weekday":string,"weekdays":[string],"recurrence_slot":string,"measure":{"value":number,"unit":string,"kind":"extensive"|"intensive","state_key":string}|null,"value_quote":string,"state_value":string,"referent_resolution":"concrete"|"collective_or_deictic","goal_ids":[string],"supersedes_ref":string,"same_as_ref":string}],"differences":[{"left_ref":"C01","right_ref":"C02","support":[{"ref":"C03","quote":string}]}]}',
  "1. observations: Up to 24 entries (emit separate entries for the same ref if it states multiple items/people/weekdays, or use weekdays). Set subject_match='false' when the fact belongs to someone outside the person or holder set asked about; set category_match='true' when the span attests a qualifying item, state, or Premise goal endpoint ('false' if unrelated, 'unknown' if ambiguous). Use actor for the acting person, holder for who explicitly holds the item or mutable state, ALWAYS populate item_class with a concise domain noun phrase grounded in the span/question (e.g. 'ice-cream', 'dance-studio', 'nintendo-game', 'fitness-class'), entity_slug for the referenced object/place/event, state_key for intensive attributes, bindings for named Premise goal variables, and referent_resolution='collective_or_deictic' for both plural ('those paintings', 'these little guys') AND singular unnamed deictics ('this one', 'this series', 'food like this') when individual referents are not named.",
  "2. Temporal, numeric, & relation grounding: Emit event_start_date, event_end_date, and verbatim proper-substring time_quote ONLY when the span (or an adjacent span in the same slice) states a date or relative period (omit all three when undated). Emit measure + verbatim value_quote ONLY for explicit numeric literals. Cite applicable goal_ids. For each named role in join_vars, output_vars or required_bindings (including referent/holder), give its value only when the source supports that role; leave unknown roles absent. An adjacent turn label is navigation context and cannot serve as a quote or supply a missing premise. Set supersedes_ref 'C<j>'/'P<k>' when updating an earlier value for the same holder & state_key, and same_as_ref 'C<j>'/'P<k>' when two spans refer to the same entity/event.",
  "3. differences: For two observations with distinct referents explicitly attested by the sources, give their unambiguous C or prior P refs and 1..4 supporting C refs with verbatim quotes that attest the distinction. Different handles or names and missing same_as_ref alone do not attest distinctness. Otherwise return []."
].join("\n");

export interface BuiltTaskEvidenceProposals {
  readonly request: CallerTaskEvidenceRequest;
  readonly status: "ok" | "empty" | "fallback";
  readonly count: number;
}

function parseObservationProposals(
  rawList: unknown, menu: readonly CandidateSpanMenuEntry[], byRef: ReadonlyMap<string, CandidateSpanMenuEntry>,
  identitySort?: ObservationIdentitySort, premiseGoals?: readonly PremiseGoal[], priorProposals?: readonly CallerObservationProposal[],
  targetSubject?: string, temporalRequirement?: TaskTemporalRequirement
): { readonly proposals: CallerObservationProposal[]; readonly equalityProposals: CallerEqualityEdgeProposal[]; readonly refIndices: ReadonlyMap<string, readonly number[]> } {
  const isWeekdaySort = identitySort?.kind === "recurrence_slot" && identitySort.projection === "weekday";
  const knownGoalIds = new Set((premiseGoals ?? []).map((g) => g.goal_id));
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
    if (targetSubject !== undefined && targetSubject !== "user" && targetSubject !== "assistant" && subj === "true") {
      if (holder !== undefined && holder !== "user" && holder !== "assistant" && holder !== targetSubject
        && !(premiseGoals ?? []).some((g) => g.required_bindings?.actor === holder || g.required_bindings?.holder === holder || g.required_bindings?.possessor === holder)) {
        subj = "false";
      }
      const obsSubject = actor ?? (target.speaker !== undefined ? normalizeBindingValueForKey("actor", target.speaker) : undefined);
      if (obsSubject !== undefined && obsSubject !== "user" && obsSubject !== "assistant" && obsSubject !== targetSubject) {
        const mentionsTarget = target.text.normalize("NFKC").toLowerCase().includes(targetSubject.replace(/-/gu, " ")) && holder === targetSubject;
        if (!mentionsTarget) subj = "false";
      }
    }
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
        const mapped = m !== null ? premiseGoals?.[Number(m[1]) - 1]?.goal_id : undefined;
        return mapped === undefined ? [] : [mapped];
      }))].slice(0, 16);

    const spanTokens = extractSpanNumericTokens(target.text);
    const hasEventBounds = obs?.event_start_date !== undefined || obs?.event_end_date !== undefined;
    const legacyDate = hasEventBounds ? undefined : parseValidIsoDate(obs?.effective_date);
    let startDate = hasEventBounds ? parseValidIsoDate(obs?.event_start_date) : legacyDate;
    let endDate = hasEventBounds ? parseValidIsoDate(obs?.event_end_date) : legacyDate;
    const rawTimeQuote = typeof obs?.time_quote === "string" ? obs.time_quote.trim() : "";
    if ((real === "realized_current" || real === "realized_historical") && target.recordedAt !== undefined && startDate !== undefined && endDate !== undefined) {
      const recDate = parseValidIsoDate(target.recordedAt.slice(0, 10));
      if (recDate !== undefined) {
        const utcMs = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
        if (utcMs(startDate) > utcMs(recDate) + 86_400_000) {
          if (!/\b\d{4}\b/u.test(rawTimeQuote)) {
            const shiftedStart = parseValidIsoDate(`${Number(startDate.slice(0, 4)) - 1}${startDate.slice(4)}`);
            const shiftedEnd = parseValidIsoDate(`${Number(endDate.slice(0, 4)) - 1}${endDate.slice(4)}`);
            if (shiftedStart !== undefined && shiftedEnd !== undefined && shiftedStart <= shiftedEnd && utcMs(shiftedStart) <= utcMs(recDate) + 86_400_000) {
              startDate = shiftedStart; endDate = shiftedEnd;
            } else {
              startDate = undefined; endDate = undefined;
            }
          }
        }
      }
    }
    const timeCitation = startDate !== undefined && endDate !== undefined && startDate <= endDate
      ? resolveTemporalInSlice(target, indexBySpanId.get(target.spanId) ?? 0, spanTokens, rawTimeQuote, menu)
      : undefined;
    let temporalReading = timeCitation !== undefined && startDate !== undefined && endDate !== undefined
      ? { kind: "interval" as const, start_iso: `${startDate}T00:00:00.000Z`, end_iso: `${endDate}T23:59:59.999Z`, time_span_id: timeCitation.timeSpanId, caller_time_quote: timeCitation.callerTimeQuote }
      : { kind: "undated" as const };
    if (isWeekdaySort && temporalRequirement?.kind !== "within_window") temporalReading = { kind: "undated" as const };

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
    const referentResolution = resolveReferentResolution(obs?.referent_resolution, obs?.entity_slug, slug, target.text);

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
}>;

export function buildTaskEvidenceContractRequest(input: TaskEvidenceContractOptions): CallerTaskEvidenceRequest {
  return CallerTaskEvidenceRequestSchema.parse({
    mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS,
    contract: {
      objective: input.objective,
      ...(input.identitySort === undefined ? {} : { identity_sort: input.identitySort }),
      ...(input.subjectRequirement === undefined ? {} : { subject_requirement: input.subjectRequirement }),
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
    request: baseRequest, status, count: 0
  });
  if (input.menu.length === 0) return fallback("empty");
  const byRef = new Map(input.menu.map((m) => [m.ref, m]));
  const menuText = input.menu.map((m) => {
    const rec = m.recordedAt ? ` | recorded=${formatIsoWithUtcWeekday(m.recordedAt) ?? m.recordedAt}` : "";
    const sp = m.speaker ? ` | speaker=${m.speaker}` : "";
    const adjacent = m.adjacentContext === undefined ? "" : ` | ${m.adjacentContext.relation} relative to ${JSON.stringify(m.adjacentContext.anchorText.replace(/\s+/gu, " "))}`;
    return `[${m.ref}${rec}${sp}] "${m.text.replace(/\s+/gu, " ").trim()}"${adjacent}`;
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
    const raw = await input.chat(PROPOSAL_GROUNDING_SYSTEM, `Current date: ${input.questionDate}\nQuestion: ${input.question}${holdersSection}\n\nCandidate spans:\n${menuText}${goalsSection}${priorSection}${gapsSection}`);
    const parsed = parseJsonLenient(raw);
    if (parsed === undefined || (!Array.isArray(parsed.observations) && !Array.isArray(parsed.differences))) {
      return fallback("fallback");
    }
    const { proposals, equalityProposals, refIndices } = parseObservationProposals(parsed.observations, input.menu, byRef, input.identitySort, input.premiseGoals, input.priorProposals, input.targetSubject, input.temporalRequirement);
    const differenceProposals = resolveWitnessedDifferenceProposals(parsed.differences, proposals, refIndices, byRef, input.priorProposals);
    return {
      request: CallerTaskEvidenceRequestSchema.parse({
        ...baseRequest,
        ...(proposals.length === 0 ? {} : { observation_proposals: proposals }),
        ...(equalityProposals.length === 0 ? {} : { equality_proposals: equalityProposals }),
        ...(differenceProposals.length === 0 ? {} : { difference_proposals: differenceProposals })
      }),
      status: proposals.length > 0 || differenceProposals.length > 0 ? "ok" : "empty", count: proposals.length
    };
  } catch { return fallback("fallback"); }
}
