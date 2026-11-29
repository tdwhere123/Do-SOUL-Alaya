import {
  admitGroundedDifferenceEdge, admitGroundedEqualityEdge, admitGroundedObservation, fieldContractSha256
} from "@do-soul/alaya-core";
import {
  CallerTaskEvidenceRequestSchema, TASK_EVIDENCE_MAX_OBSERVATION_STEPS, TaskContractSchema,
  canonicalJson, compareObservationInstants, ftsSurfaceTokens, normalizeObservationInstantToUtc,
  type CallerTaskEvidenceRequest, type GroundedDifferenceEdge, type GroundedEqualityEdge,
  type GroundedObservation, type GroundedObservationInput, type HostSpanCatalog,
  type ObservationReadTarget, type PremiseGoal, type TaskContract, type TemporalReadingInput
} from "@do-soul/alaya-protocol";
import { asPublicRecord } from "./qa-public-recall.js";
import type { GroundingCatalogs, GroundingProposal } from "./qa-task-evidence-catalog.js";

const DATE_ONLY_ISO_RE = /^\d{4}-\d{2}-\d{2}$/u;
const FLEX_DATE_RE = /^(\d{4})[-/](\d{2})[-/](\d{2})(?:[^\d]+(\d{2}):(\d{2})(?::(\d{2}))?)?/u;
const HOLDER_ECHO_RE = /^(?:self[_-]user|other[_-]person|assistant|unspecified)$/iu;
const SPAN_REF_ECHO_RE = /^C\d+:S\d+$/iu;
const SEVEN_DAYS_MS = 7 * 86_400_000;

export interface GroundingAdmission {
  readonly contract: TaskContract | undefined;
  readonly observations: readonly GroundedObservation[];
  readonly equality_edges: readonly GroundedEqualityEdge[];
  readonly difference_edges: readonly GroundedDifferenceEdge[];
  readonly rejectedMentions: number;
}

export function admitGroundingProposal(
  proposal: GroundingProposal, catalogs: GroundingCatalogs, question: string, questionDate?: string
): GroundingAdmission {
  const rawTaskKind = asBoundedId(asPublicRecord(proposal.contract)?.task_kind);
  const contract = sanitizeTaskContract(proposal.contract, question, questionDate);
  const entries: AdmittedEntry[] = [], usedObsIds = new Set<string>();
  const seenKeys = new Map<string, string>(), idRemap = new Map<string, string>();
  let rejectedMentions = 0;

  for (const [idx, rawMention] of proposal.mentions.entries()) {
    const rawObsId = asBoundedId(rawMention.observation_id) ?? `obs-${idx + 1}`;
    for (const { mention, forceCategoryFalse } of expandConjunctionMentions(rawMention, contract)) {
      let uniqueObsId = rawObsId;
      for (let s = idx + 1; usedObsIds.has(uniqueObsId); s += 1) {
        const tag = `_${s}`;
        uniqueObsId = `${rawObsId.slice(0, 128 - tag.length)}${tag}`;
      }
      const entry = admitMention(mention, uniqueObsId, catalogs, contract, rawTaskKind, forceCategoryFalse);
      if (entry === undefined) { rejectedMentions += 1; continue; }
      const { obs } = entry;
      const dedupKey = `${obs.root_id}\0${obs.mention_span.span_id}\0${obs.canonical_key ?? obs.observation_id}\0${obs.bindings?.weekday ?? ""}\0${obs.bindings?.holder ?? ""}\0${obs.bindings?.item_class ?? ""}`;
      const existingId = seenKeys.get(dedupKey);
      if (existingId !== undefined) {
        idRemap.set(obs.observation_id, existingId);
        if (rawObsId !== obs.observation_id && !idRemap.has(rawObsId)) idRemap.set(rawObsId, existingId);
        continue;
      }
      usedObsIds.add(obs.observation_id);
      seenKeys.set(dedupKey, obs.observation_id);
      idRemap.set(obs.observation_id, obs.observation_id);
      entries.push(entry);
    }
  }
  const admitted = entries.map((e) => e.obs), admittedIds = new Set(admitted.map((r) => r.observation_id));
  const explicitEq = admitRelationEdges("eq", proposal.equality_edges, admitted, admittedIds, idRemap, catalogs, admitGroundedEqualityEdge);
  const explicitDiff = admitRelationEdges("diff", proposal.difference_edges, admitted, admittedIds, idRemap, catalogs, admitGroundedDifferenceEdge);
  const synth = synthesizeCrossChunkEdges(admitted, explicitEq, explicitDiff, catalogs, contract, rawTaskKind);
  const equalityEdges = [...explicitEq, ...synth.equality_edges];
  return {
    contract, rejectedMentions, equality_edges: equalityEdges,
    observations: unifyEquatedSortBindings(entries, equalityEdges, contract?.identity_sort),
    difference_edges: [...explicitDiff, ...synth.difference_edges]
  };
}

type AdmittedEntry = { readonly obs: GroundedObservation; readonly catalog: HostSpanCatalog; readonly candidate: GroundedObservationInput };

export function buildCallerTaskEvidence(admission: GroundingAdmission, maxObservationSteps: number): CallerTaskEvidenceRequest | undefined {
  if (admission.contract === undefined) return undefined;
  const parsed = CallerTaskEvidenceRequestSchema.safeParse({
    mode: "select", contract: admission.contract, observations: admission.observations,
    equality_edges: admission.equality_edges, difference_edges: admission.difference_edges,
    guard_constraints: [], max_observation_steps: clampObservationSteps(maxObservationSteps)
  });
  return parsed.success ? parsed.data : undefined;
}

const normSlug = (v: string) => v.normalize("NFKC").trim().toLowerCase().replace(/[\s_-]+/gu, "-");
const pairKey = (a: string, b: string) => (a < b ? `${a}\0${b}` : `${b}\0${a}`);
function expandConjunctionMentions(
  mention: Record<string, unknown>, contract: TaskContract | undefined
): readonly Readonly<{ mention: Record<string, unknown>; forceCategoryFalse: boolean }>[] {
  if (contract?.identity_sort?.kind !== "holder_item_class") return [{ mention, forceCategoryFalse: false }];
  const holderByNorm = new Map(contract.identity_sort.holders.map((h) => [normSlug(h), h]));
  const rawPreds = Array.isArray(mention.satisfied_predicates) ? mention.satisfied_predicates
    : asString(asPublicRecord(mention.bindings)?.holder) !== undefined ? [asPublicRecord(mention.bindings)!.holder] : [];
  const matched = [...new Set(rawPreds.flatMap((x) => { const h = asString(x) === undefined ? undefined : holderByNorm.get(normSlug(asString(x)!)); return h === undefined ? [] : [h]; }))];
  if (matched.length === 0) return [{ mention, forceCategoryFalse: true }];
  if (mentionPolarity(mention) === "false" || mentionCategory(mention) === "false") return [{ mention, forceCategoryFalse: false }];
  const baseBindings = asPublicRecord(mention.bindings) ?? {};
  const itemSlug = asCanonicalId(cleanEntityId(mention.item_id) ?? cleanEntityId(mention.binding_key)
    ?? cleanEntityId(mention.entity_binding) ?? asString(mention.verbatim_text) ?? asString(mention.quote));
  return matched.map((holder) => ({
    mention: { ...mention, bindings: { ...baseBindings, holder, ...(itemSlug === undefined ? {} : { item_class: itemSlug }) } },
    forceCategoryFalse: false
  }));
}
function computeDistinctiveTokens(active: readonly GroundedObservation[]): ReadonlySet<string>[] {
  const tokenLists = active.map((o) => o.canonical_key === undefined ? []
    : ftsSurfaceTokens(o.canonical_key.normalize("NFKC").toLowerCase()).map((t) => t.text).filter((t) => t.length >= 2 || /^\d+$/u.test(t)));
  const keyFreq = new Map<string, number>(), seenKeys = new Set<string>();
  active.forEach((o, i) => {
    if (o.canonical_key === undefined || seenKeys.has(o.canonical_key)) return;
    seenKeys.add(o.canonical_key);
    for (const tok of new Set(tokenLists[i]!)) keyFreq.set(tok, (keyFreq.get(tok) ?? 0) + 1);
  });
  const boilerplate = seenKeys.size >= 3 ? new Set([...keyFreq].filter(([, c]) => c >= 3).map(([t]) => t)) : new Set<string>();
  return tokenLists.map((toks) => { const f = toks.filter((t) => !boilerplate.has(t)); return new Set(f.length >= 1 ? f : toks); });
}
function canAutoEquate(a: GroundedObservation, b: GroundedObservation, tokA: ReadonlySet<string>, tokB: ReadonlySet<string>): boolean {
  const keyMatch = (a.canonical_key !== undefined && a.canonical_key === b.canonical_key)
    || (tokA.size > 0 && tokB.size > 0 && ([...tokA].every((t) => tokB.has(t)) || [...tokB].every((t) => tokA.has(t))));
  if (!keyMatch || (a.measure !== undefined && b.measure !== undefined && a.measure.value !== b.measure.value)) return false;
  return !(a.temporal_reading.kind === "interval" && b.temporal_reading.kind === "interval"
    && Math.abs(Date.parse(a.temporal_reading.start_iso) - Date.parse(b.temporal_reading.start_iso)) > SEVEN_DAYS_MS);
}
function buildEqUnionFind(observations: readonly GroundedObservation[], eqEdges: readonly GroundedEqualityEdge[]) {
  const parent = new Map(observations.map((o) => [o.observation_id, o.observation_id]));
  const find = (id: string): string => { let cur = id; while (parent.get(cur) !== cur) cur = parent.get(cur)!; return cur; };
  const union = (a: string, b: string): void => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb); };
  for (const e of eqEdges) if (parent.has(e.left_observation_id) && parent.has(e.right_observation_id)) union(e.left_observation_id, e.right_observation_id);
  return { find, union };
}
function unifyEquatedSortBindings(
  entries: readonly AdmittedEntry[], eqEdges: readonly GroundedEqualityEdge[], sort: TaskContract["identity_sort"]
): readonly GroundedObservation[] {
  if ((sort?.kind !== "entity" && sort?.kind !== "event_instance") || eqEdges.length === 0) return entries.map((e) => e.obs);
  const keyField = sort.kind, { find } = buildEqUnionFind(entries.map((e) => e.obs), eqEdges), compKey = new Map<string, string>();
  for (const { obs } of entries) {
    const val = obs.bindings?.[keyField], root = find(obs.observation_id);
    if (val !== undefined && (!compKey.has(root) || val.localeCompare(compKey.get(root)!) < 0)) compKey.set(root, val);
  }
  return entries.map(({ obs, catalog, candidate }) => {
    const target = compKey.get(find(obs.observation_id));
    return target === undefined || obs.bindings?.[keyField] === target ? obs
      : tryAdmit(catalog, { ...candidate, bindings: { ...(candidate.bindings ?? {}), [keyField]: target } }) ?? obs;
  });
}

function synthesizeCrossChunkEdges(
  admitted: readonly GroundedObservation[], existingEq: readonly GroundedEqualityEdge[],
  existingDiff: readonly GroundedDifferenceEdge[], catalogs: GroundingCatalogs,
  contract: TaskContract | undefined, rawTaskKind: string | undefined
): Readonly<{ equality_edges: GroundedEqualityEdge[]; difference_edges: GroundedDifferenceEdge[] }> {
  const diffPairs = new Set(existingDiff.map((d) => pairKey(d.left_observation_id, d.right_observation_id)));
  const { find, union } = buildEqUnionFind(admitted, existingEq);
  const active = admitted.filter((o) => o.subject_match !== "false" && o.category_match !== "false"
    && (contract === undefined || o.realization_state === "unknown" || contract.allowed_realization_states.includes(o.realization_state)));
  const eqOut: GroundedEqualityEdge[] = [], diffOut: GroundedDifferenceEdge[] = [];
  if (contract?.identity_sort?.kind === "entity" || contract?.identity_sort?.kind === "event_instance") {
    const tokSets = computeDistinctiveTokens(active);
    for (let i = 0; i < active.length; i += 1) {
      for (let j = i + 1; j < active.length; j += 1) {
        const a = active[i]!, b = active[j]!;
        if (find(a.observation_id) === find(b.observation_id) || diffPairs.has(pairKey(a.observation_id, b.observation_id)) || !canAutoEquate(a, b, tokSets[i]!, tokSets[j]!)) continue;
        try { eqOut.push(admitGroundedEqualityEdge({ edge_id: `auto-eq-${eqOut.length + 1}`, left_observation_id: a.observation_id,
          right_observation_id: b.observation_id, epistemic_status: "structural_exact" }, admitted, catalogs.catalogs)); union(a.observation_id, b.observation_id); } catch { continue; }
      }
    }
  }
  if (rawTaskKind === "measure_sum") {
    const measured = active.filter((o) => o.measure?.kind === "extensive" && o.canonical_key !== undefined);
    for (let i = 0; i < measured.length; i += 1) {
      for (let j = i + 1; j < measured.length; j += 1) {
        const a = measured[i]!, b = measured[j]!, pk = pairKey(a.observation_id, b.observation_id);
        if (a.canonical_key === b.canonical_key || find(a.observation_id) === find(b.observation_id) || diffPairs.has(pk)) continue;
        try { diffOut.push(admitGroundedDifferenceEdge({ edge_id: `auto-diff-${diffOut.length + 1}`, left_observation_id: a.observation_id,
          right_observation_id: b.observation_id, epistemic_status: "structural_exact" }, admitted, catalogs.catalogs)); diffPairs.add(pk); } catch { continue; }
      }
    }
  }
  return { equality_edges: eqOut, difference_edges: diffOut };
}

function sanitizeTaskContract(value: unknown, question: string, questionDate?: string): TaskContract | undefined {
  const record = asPublicRecord(value) ?? {}, taskKind = asBoundedId(record.task_kind);
  const queryTokens = collectQueryTokens(question, record.bridge_hints);
  const identitySort = mapIdentitySort(record.identity_sort, record.required_predicates ?? record.required_holders);
  const premiseGoals = mapPremiseGoals(record.premise_goals, record.temporal_diff);
  const allowedRealizationStates: TaskContract["allowed_realization_states"] = record.include_planned === false
    ? ["realized_current", "realized_historical"]
    : record.include_planned === true || (taskKind !== "count" && taskKind !== "measure_sum")
      ? ["realized_current", "realized_historical", "planned_or_hypothetical"] : ["realized_current", "realized_historical"];
  const candidate = {
    contract_version: 1 as const, task_revision: "qa-task-1", query_digest: fieldContractSha256(canonicalJson(question)),
    ...(queryTokens.length === 0 ? {} : { query_tokens: queryTokens }), objective: mapObjective(record, questionDate),
    ...(identitySort === undefined ? {} : { identity_sort: identitySort }), ...(premiseGoals === undefined ? {} : { premise_goals: premiseGoals }),
    subject_requirement: record.subject_requirement === "attributed_match" ? "attributed_match" : "any",
    temporal_requirement: mapTemporalRequirement(record.time_window, record.time_windows, questionDate),
    allowed_realization_states: allowedRealizationStates, declared_scope: { domain_id: "qa-open", scope_kind: "open_corpus" }
  };
  const parsed = TaskContractSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  const fallback = TaskContractSchema.safeParse({
    ...candidate, objective: { kind: "open_qa" }, subject_requirement: "any",
    temporal_requirement: { kind: "any" }, premise_goals: undefined, identity_sort: undefined
  });
  return fallback.success ? fallback.data : undefined;
}
function collectQueryTokens(question: string, bridgeHints: unknown): string[] {
  const seen = new Set<string>();
  const addTokens = (text: string): void => {
    for (const tok of ftsSurfaceTokens(text.normalize("NFKC").toLowerCase())) {
      if (tok.text.length >= 2 && tok.text.length <= 128 && seen.size < 64) seen.add(tok.text);
    }
  };
  addTokens(question);
  for (const hint of stringArray(bridgeHints, 16, 128)) addTokens(hint);
  return [...seen];
}
function mapObjective(record: Record<string, unknown>, questionDate?: string): TaskContract["objective"] {
  const kind = asBoundedId(record.task_kind);
  if (kind === "count" || kind === "measure_sum") return { kind: "exact_count" };
  if (kind === "existence") return { kind: "at_least_k", threshold_k: 1 };
  if (kind === "state_latest") {
    const asOf = normalizeInstant(questionDate, "end") ?? normalizeInstant(asString(asPublicRecord(record.latest)?.as_of_iso), "end");
    return asOf === undefined ? { kind: "latest" } : { kind: "latest", as_of_iso: asOf };
  }
  return { kind: "open_qa" };
}
function mapTemporalRequirement(timeWindow: unknown, timeWindows: unknown, questionDate?: string): TaskContract["temporal_requirement"] {
  const rawList = Array.isArray(timeWindows) && timeWindows.length > 0 ? timeWindows.slice(0, 16) : timeWindow !== undefined && timeWindow !== null ? [timeWindow] : [];
  const valid: Array<{ start_iso: string; end_iso: string }> = [];
  for (const item of rawList) {
    const rec = asPublicRecord(item), rawStart = asString(rec?.start_iso), rawEnd = asString(rec?.end_iso) ?? rawStart;
    const startIso = normalizeInstant(rawStart, "start"), endIso = normalizeInstant(rawEnd, "end");
    if (startIso === undefined || endIso === undefined) continue;
    if (rawStart !== undefined && !DATE_ONLY_ISO_RE.test(rawStart.trim()) && startIso === endIso) continue;
    if ((compareObservationInstants(startIso, endIso) ?? 1) <= 0) valid.push({ start_iso: startIso, end_iso: endIso });
  }
  if (valid.length === 0) return { kind: "any" };
  const qDay = normalizeInstant(questionDate, "end")?.slice(0, 10);
  if (valid.length === 1 && qDay !== undefined && valid[0]!.start_iso.slice(0, 10) === qDay && valid[0]!.end_iso.slice(0, 10) === qDay) return { kind: "any" };
  valid.sort((a, b) => compareObservationInstants(a.start_iso, b.start_iso) ?? 0);
  let minStart = valid[0]!.start_iso, maxEnd = valid[0]!.end_iso;
  for (const iv of valid.slice(1)) {
    if ((compareObservationInstants(iv.start_iso, minStart) ?? 0) < 0) minStart = iv.start_iso;
    if ((compareObservationInstants(iv.end_iso, maxEnd) ?? 0) > 0) maxEnd = iv.end_iso;
  }
  return { kind: "within_window", start_iso: minStart, end_iso: maxEnd, ...(valid.length >= 2 ? { intervals: valid } : {}), interpretation_clock: normalizeInstant(questionDate, "end") ?? maxEnd };
}
function mapIdentitySort(value: unknown, requiredPredicates?: unknown): TaskContract["identity_sort"] | undefined {
  const kind = asString(value);
  if (kind === "weekday_slot") return { kind: "recurrence_slot", projection: "weekday" };
  if (kind === "activity_slot") return { kind: "recurrence_slot", projection: "activity_slot" };
  if (kind === "conjunction_intersection" || kind === "holder_item_class") {
    const holders = stringArray(requiredPredicates, 16, 128);
    return holders.length >= 2 ? { kind: "holder_item_class", holders } : holders.length === 1 ? { kind: "entity" } : undefined;
  }
  if (kind === "event_episode" || kind === "event_instance") return { kind: "event_instance" };
  return kind === "entity" || kind === "type_category" || kind === "attribute_state" ? { kind: "entity" } : undefined;
}
function mapPremiseGoals(value: unknown, temporalDiff: unknown): readonly PremiseGoal[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const diff = asPublicRecord(temporalDiff), startGoal = asBoundedId(diff?.start_goal_id), endGoal = asBoundedId(diff?.end_goal_id);
  const goals: PremiseGoal[] = [];
  for (const item of value.slice(0, 16)) {
    const record = asPublicRecord(item), goalId = asBoundedId(record?.goal_id);
    if (goalId === undefined) continue;
    const focusTokens = stringArray(record?.focus_tokens, 16, 128), joinVars = boundedIdArray(record?.join_vars, 8), outputVars = boundedIdArray(record?.output_vars, 8);
    const endpointOrder = goalId === startGoal ? 0 : goalId === endGoal ? 1 : undefined;
    goals.push({
      goal_id: goalId, ...(focusTokens.length === 0 ? {} : { focus_tokens: focusTokens }),
      ...(joinVars.length === 0 ? {} : { join_vars: joinVars }), ...(outputVars.length === 0 ? {} : { output_vars: outputVars }),
      ...(endpointOrder === undefined ? {} : { endpoint_order: endpointOrder })
    });
  }
  if (goals.length === 0) return undefined;
  if (goals.length >= 2) {
    const joinCounts = new Map<string, number>();
    for (const g of goals) for (const j of new Set(g.join_vars ?? [])) joinCounts.set(j, (joinCounts.get(j) ?? 0) + 1);
    const sharesJoin = [...joinCounts.values()].some((c) => c > 1), firstOut = goals[0]!.output_vars ?? [];
    if (sharesJoin && firstOut.length > 0 && goals.every((g) => (g.output_vars ?? []).length === firstOut.length && (g.output_vars ?? []).every((v, i) => v === firstOut[i]))) {
      return goals.map((g, idx) => idx === goals.length - 1 ? g : (({ output_vars: _cleared, ...rest }) => rest)(g));
    }
  }
  return goals;
}
function spanMatchesQuote(spanText: string, quote: string): boolean {
  return spanText.includes(quote) || spanText.normalize("NFKC").includes(quote.normalize("NFKC"));
}
function snapSpanByQuote(
  catalogs: GroundingCatalogs, spanRef: string, directCatalog: HostSpanCatalog | undefined, quote: string
): GroundingCatalogs["bySpanRef"] extends ReadonlyMap<string, infer V> ? V | undefined : never {
  const catMatch = /^C(\d+):/iu.exec(spanRef), cited = directCatalog ?? (catMatch !== null ? catalogs.catalogs[Number(catMatch[1]) - 1] : undefined);
  const shortest = (matches: readonly { catalog: HostSpanCatalog; span: HostSpanCatalog["spans"][number] }[]) =>
    [...matches].sort((a, b) => a.span.text.length - b.span.text.length)[0];
  if (cited !== undefined) {
    const local = cited.spans.filter((s) => s.kind !== "exposure" && spanMatchesQuote(s.text, quote)).map((span) => ({ catalog: cited, span }));
    if (local.length > 0) return shortest(local);
  }
  if (quote.length >= 16) {
    const global = catalogs.catalogs.flatMap((catalog) =>
      catalog.spans.filter((s) => s.kind !== "exposure" && spanMatchesQuote(s.text, quote)).map((span) => ({ catalog, span }))
    );
    if (global.length > 0 && new Set(global.map((m) => m.catalog)).size === 1) return shortest(global);
  }
  return undefined;
}
function admitMention(
  mention: Record<string, unknown>, observationId: string, catalogs: GroundingCatalogs,
  contract: TaskContract | undefined, rawTaskKind: string | undefined, forceCategoryFalse: boolean
): AdmittedEntry | undefined {
  const spanRef = asBoundedId(mention.span_id);
  if (spanRef === undefined) return undefined;
  const directBinding = catalogs.bySpanRef.get(spanRef), quote = asString(mention.verbatim_text) ?? asString(mention.quote);
  const binding = quote === undefined ? directBinding
    : directBinding !== undefined && spanMatchesQuote(directBinding.span.text, quote) ? directBinding
      : snapSpanByQuote(catalogs, spanRef, directBinding?.catalog, quote);
  if (binding === undefined) return undefined;
  const { catalog, span } = binding;
  const base = buildObservationCandidate(mention, observationId, span.span_id, catalog, catalogs, contract, rawTaskKind, forceCategoryFalse);
  const primary = tryAdmit(catalog, base);
  if (primary !== undefined) return { obs: primary, catalog, candidate: base };
  if (base.temporal_reading.kind === "undated") return undefined;
  const undated = { ...base, temporal_reading: { kind: "undated" as const } };
  const fallback = tryAdmit(catalog, undated);
  return fallback === undefined ? undefined : { obs: fallback, catalog, candidate: undated };
}
function tryAdmit(catalog: HostSpanCatalog, candidate: GroundedObservationInput): GroundedObservation | undefined {
  try { const result = admitGroundedObservation(catalog, candidate); return result.status === "admitted" ? result.observation : undefined; }
  catch { return undefined; }
}
function buildObservationCandidate(
  mention: Record<string, unknown>, observationId: string, spanId: string, catalog: HostSpanCatalog,
  catalogs: GroundingCatalogs, contract: TaskContract | undefined, rawTaskKind: string | undefined, forceCategoryFalse: boolean
): GroundedObservationInput {
  const canonicalKey = asCanonicalId(cleanEntityId(mention.item_id) ?? cleanEntityId(mention.binding_key) ?? cleanEntityId(mention.entity_binding));
  const temporal = mapTemporalReading(mention, spanId, catalog, catalogs, contract);
  const effectiveAt = temporal.kind === "interval" ? temporal.start_iso : undefined;
  const goalIds = boundedIdArray(mention.satisfied_goal_ids ?? mention.goal_ids, 16), bindings = mapVariableBindings(mention, contract?.identity_sort);
  const measure = rawTaskKind === "count" || contract?.identity_sort?.kind === "recurrence_slot" ? undefined : mapMeasure(mention.measure, mention.state_update, rawTaskKind === "measure_sum");
  const stateVal = stateValue(mention), supersedes = asBoundedId(mention.supersedes_observation_id), slot = catalog.exposure.delivery_slot;
  return {
    observation_id: observationId, task_revision: contract?.task_revision ?? "qa-task-1",
    root_id: catalog.exposure.root_id, source_version: catalog.exposure.source_version, content_digest: catalog.exposure.content_digest,
    mention_span_id: spanId, ...(canonicalKey === undefined ? {} : { canonical_key: canonicalKey }),
    subject_match: mentionSubjectMatch(mention, contract), category_match: forceCategoryFalse ? "false" : mentionCategory(mention),
    realization_state: mentionRealization(mention), temporal_reading: temporal,
    ...(effectiveAt === undefined ? {} : { effective_at_iso: effectiveAt }), ...(catalog.exposure.recorded_at === undefined ? {} : { recorded_at: catalog.exposure.recorded_at }),
    ...(bindings === undefined ? {} : { bindings }), ...(goalIds.length === 0 ? {} : { goal_ids: goalIds }),
    ...(measure === undefined ? {} : { measure }), ...(stateVal === undefined ? {} : { state_value: stateVal }),
    ...(supersedes === undefined ? {} : { supersedes_observation_id: supersedes }),
    read_target: { kind: "pinned_source", workspace_id: catalog.exposure.workspace_id, root_id: catalog.exposure.root_id,
      source_version: catalog.exposure.source_version, content_digest: catalog.exposure.content_digest,
      ...(slot === undefined ? {} : { delivery_id: slot.delivery_id, label: slot.label }) }
  };
}
function mapTemporalReading(
  mention: Record<string, unknown>, fallbackSpanId: string, catalog: HostSpanCatalog,
  catalogs: GroundingCatalogs, contract: TaskContract | undefined
): TemporalReadingInput {
  const record = asPublicRecord(mention.time_binding), hasBinding = record !== undefined && record.kind !== "unbound";
  const fallbackDate = asString(mention.date_iso);
  if (!hasBinding && fallbackDate === undefined) return { kind: "undated" };
  const rawStart = hasBinding ? asString(record.start_iso) : fallbackDate;
  const rawEnd = hasBinding ? (asString(record.end_iso) ?? rawStart) : (asString(mention.end_iso) ?? fallbackDate);
  const startIso = normalizeInstant(rawStart, "start"), endIso = normalizeInstant(rawEnd, "end");
  if (startIso === undefined || endIso === undefined || (compareObservationInstants(startIso, endIso) ?? 1) > 0) return { kind: "undated" };
  const dateBasis = asString(mention.date_basis), quote = (asString(mention.verbatim_text) ?? asString(mention.quote) ?? "").toLowerCase();
  const recDay = normalizeInstant(catalog.exposure.recorded_at, "start")?.slice(0, 10);
  const isSessionLogged = dateBasis === "session_logged"
    || (dateBasis !== "explicit_or_deictic" && recDay !== undefined && startIso.slice(0, 10) === recDay && !/\btoday\b/u.test(quote));
  if (isSessionLogged && contract?.temporal_requirement.kind === "within_window"
    && (compareObservationInstants(startIso, contract.temporal_requirement.end_iso) ?? 0) > 0) return { kind: "undated" };
  const candidateSpanRef = hasBinding ? asBoundedId(record.time_span_id) : undefined;
  const refBinding = candidateSpanRef === undefined ? undefined : catalogs.bySpanRef.get(candidateSpanRef);
  const sameSpanId = refBinding !== undefined && refBinding.catalog === catalog ? refBinding.span.span_id
    : candidateSpanRef !== undefined && catalog.spans.some((s) => s.span_id === candidateSpanRef) ? candidateSpanRef : undefined;
  return { kind: "interval", start_iso: startIso, end_iso: endIso, time_span_id: sameSpanId ?? fallbackSpanId };
}
function mapVariableBindings(mention: Record<string, unknown>, identitySort: TaskContract["identity_sort"]): Record<string, string> | undefined {
  const out: Record<string, string> = {}, raw = asPublicRecord(mention.bindings);
  if (raw !== undefined) {
    for (const [key, val] of Object.entries(raw)) {
      const k = asBoundedId(key), v = typeof val === "number" && Number.isFinite(val) ? String(val) : typeof val === "boolean" ? String(val) : asString(val);
      if (k !== undefined && v !== undefined && v.length <= 256 && Object.keys(out).length < 16) out[k] = v;
    }
  }
  const rawWeekday = mention.weekday;
  if (((typeof rawWeekday === "number" && Number.isInteger(rawWeekday) && rawWeekday >= 1 && rawWeekday <= 7)
    || (typeof rawWeekday === "string" && /^[1-7]$/u.test(rawWeekday.trim()))) && out.weekday === undefined && Object.keys(out).length < 16) {
    out.weekday = String(rawWeekday).trim();
  }
  const update = asPublicRecord(mention.state_update), sortKey = cleanEntityId(mention.item_id) ?? cleanEntityId(mention.binding_key) ?? cleanEntityId(mention.entity_binding);
  if ((identitySort?.kind === "entity" || identitySort?.kind === "event_instance") && sortKey !== undefined && sortKey.length <= 256 && out[identitySort.kind] === undefined && Object.keys(out).length < 16) {
    out[identitySort.kind] = sortKey;
  }
  const entity = cleanEntityId(update?.entity_key) ?? cleanEntityId(mention.item_id) ?? cleanEntityId(mention.entity_binding), attr = asString(update?.attribute_key);
  if (entity !== undefined && entity.length <= 256 && out.entity === undefined && Object.keys(out).length < 16) out.entity = entity;
  if (attr !== undefined && attr.length <= 256 && out.attribute === undefined && Object.keys(out).length < 16) out.attribute = attr;
  return Object.keys(out).length === 0 ? undefined : out;
}

function mentionPolarity(mention: Record<string, unknown>): "true" | "false" | "unknown" {
  const polarity = asString(mention.polarity), leanStatus = asString(mention.status), status = asString(asPublicRecord(mention.qualification)?.status);
  if (polarity === "negated" || leanStatus === "negated" || leanStatus === "disqualified" || status === "disqualified") return "false";
  return polarity === "hypothetical" || polarity === "queried" || status === "guarded" ? "unknown" : "true";
}
function mentionCategory(mention: Record<string, unknown>): "true" | "false" | "unknown" {
  const leanStatus = asString(mention.status), status = asString(asPublicRecord(mention.qualification)?.status);
  return status === "disqualified" || leanStatus === "disqualified" ? "false" : status === "guarded" ? "unknown" : "true";
}
function mentionSubjectMatch(mention: Record<string, unknown>, contract: TaskContract | undefined): "true" | "false" | "unknown" {
  const base = mentionPolarity(mention);
  if (base === "true" && contract?.subject_requirement === "attributed_match") {
    const holder = asString(mention.holder_binding) ?? asString(mention.holder);
    if (holder === "other_person" || holder === "assistant") return "false";
  }
  return base;
}
function mentionRealization(mention: Record<string, unknown>): GroundedObservation["realization_state"] {
  const value = asString(mention.realization) ?? asString(mention.status);
  return value === "planned_or_intended" || value === "planned" ? "planned_or_hypothetical" : value === "uncertain" ? "unknown" : "realized_current";
}
function mapMeasure(value: unknown, stateUpdate: unknown, forceExtensive = false): GroundedObservationInput["measure"] | undefined {
  const record = asPublicRecord(value);
  if (record === undefined || typeof record.value !== "number" || !Number.isFinite(record.value)) return undefined;
  const rawUnit = asString(record.unit);
  if (rawUnit === undefined || rawUnit.length > 64) return undefined;
  const intensive = !forceExtensive && record.extensive === false, unit = intensive ? rawUnit : rawUnit.trim().toLowerCase();
  const stateKey = intensive ? asBoundedId(asPublicRecord(stateUpdate)?.attribute_key) : undefined;
  return { value: record.value, unit, kind: intensive ? "intensive" : "extensive", ...(stateKey === undefined ? {} : { state_key: stateKey }) };
}
function stateValue(mention: Record<string, unknown>): string | undefined {
  const text = asString(asPublicRecord(mention.state_update)?.value_text);
  return text !== undefined && text.length <= 1024 ? text : undefined;
}
function admitRelationEdges<T>(
  prefix: "eq" | "diff", edges: readonly Record<string, unknown>[], observations: readonly GroundedObservation[],
  admittedIds: ReadonlySet<string>, idRemap: ReadonlyMap<string, string>, catalogs: GroundingCatalogs,
  admitFn: (input: { edge_id: string; left_observation_id: string; right_observation_id: string; supporting_spans?: readonly GroundedObservation["mention_span"][]; epistemic_status: "structural_exact" },
    observations: readonly GroundedObservation[], catalogs: readonly HostSpanCatalog[]) => T
): T[] {
  const admitted: T[] = [];
  for (const [index, edge] of edges.entries()) {
    const rawLeft = asBoundedId(edge.left_observation_id), rawRight = asBoundedId(edge.right_observation_id);
    if (rawLeft === undefined || rawRight === undefined) continue;
    const left = idRemap.get(rawLeft) ?? rawLeft, right = idRemap.get(rawRight) ?? rawRight;
    if (left === right || !admittedIds.has(left) || !admittedIds.has(right)) continue;
    const witness = asBoundedId(edge.witness_span_id), binding = witness === undefined ? undefined : catalogs.bySpanRef.get(witness);
    try { admitted.push(admitFn({ edge_id: `${prefix}-${index + 1}`, left_observation_id: left, right_observation_id: right,
      ...(binding === undefined ? {} : { supporting_spans: [binding.span] }), epistemic_status: "structural_exact" }, observations, catalogs.catalogs)); }
    catch { continue; }
  }
  return admitted;
}
function normalizeInstant(value: string | undefined, bound: "start" | "end"): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (DATE_ONLY_ISO_RE.test(trimmed)) return normalizeObservationInstantToUtc(`${trimmed}T${bound === "start" ? "00:00:00" : "23:59:59"}Z`);
  const direct = normalizeObservationInstantToUtc(trimmed);
  if (direct !== undefined) return direct;
  const m = FLEX_DATE_RE.exec(trimmed);
  if (m === null) return undefined;
  const [, y, mo, d, hh, mm, ss] = m;
  return normalizeObservationInstantToUtc(`${y}-${mo}-${d}T${hh ?? (bound === "start" ? "00" : "23")}:${mm ?? (bound === "start" ? "00" : "59")}:${ss ?? (hh !== undefined ? "00" : bound === "start" ? "00" : "59")}Z`);
}
function cleanEntityId(value: unknown): string | undefined {
  const text = asString(value);
  return text === undefined || HOLDER_ECHO_RE.test(text) || SPAN_REF_ECHO_RE.test(text) ? undefined : text;
}
function asString(value: unknown): string | undefined { return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined; }
function asBoundedId(value: unknown): string | undefined {
  const text = asString(value);
  return text !== undefined && text.length <= 128 && !/\s/u.test(text) ? text : undefined;
}
function asCanonicalId(value: unknown): string | undefined {
  const bounded = asBoundedId(value);
  if (bounded !== undefined) return bounded;
  const text = asString(value);
  if (text === undefined) return undefined;
  const slug = text.normalize("NFKC").toLowerCase().replace(/\s+/gu, "-").slice(0, 128);
  return slug.length > 0 ? slug : undefined;
}
function boundedIdArray(value: unknown, maxLen: number): string[] {
  return Array.isArray(value) ? value.flatMap((x) => { const id = asBoundedId(x); return id === undefined ? [] : [id]; }).slice(0, maxLen) : [];
}
function stringArray(value: unknown, maxItems: number, maxChars: number): string[] {
  return Array.isArray(value) ? value.flatMap((x) => { const s = asString(x); return s !== undefined && s.length <= maxChars ? [s] : []; }).slice(0, maxItems) : [];
}
function clampObservationSteps(value: number): number {
  return Number.isFinite(value) ? Math.min(TASK_EVIDENCE_MAX_OBSERVATION_STEPS, Math.max(0, Math.trunc(value))) : 4;
}
