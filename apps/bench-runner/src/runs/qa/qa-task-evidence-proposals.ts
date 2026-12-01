import {
  CallerObservationProposalSchema, CallerTaskEvidenceRequestSchema,
  type CallerObservationProposal, type CallerTaskEvidenceRequest,
  type ObservationIdentitySort, type ObservationMeasure, type TaskObjective
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { CandidateSpanMenuEntry, UnopenedDirectoryMenuEntry } from "./qa-navigator-pack.js";
import { asPublicRecord } from "./qa-public-recall.js";

export const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_DIRECTORY_LABELS = 4;
const MAX_FOLLOWUP_QUERIES = 2;
const DIRECTORY_REF_RE = /^D\d{2,4}$/u;
const ENTITY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const OBS_REF_RE = /^C\d{1,4}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const WEEKDAY_TO_ISO: Readonly<Record<string, string>> = {
  monday: "1", mon: "1", "1": "1",
  tuesday: "2", tue: "2", tues: "2", "2": "2",
  wednesday: "3", wed: "3", "3": "3",
  thursday: "4", thu: "4", thur: "4", thurs: "4", "4": "4",
  friday: "5", fri: "5", "5": "5",
  saturday: "6", sat: "6", "6": "6",
  sunday: "7", sun: "7", "7": "7"
};

const PROPOSAL_GROUNDING_SYSTEM = [
  "Select unopened directory refs [D01..Dm], optional followup_queries, and candidate span handles [C01..Ck] relevant to Question.",
  "Return ONE JSON object only:",
  '{"directory_refs":[string],"followup_queries":[string],"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","entity_slug":string,"effective_date":string,"weekday":string,"recurrence_slot":string,"measure":{"value":number,"unit":string,"kind":"extensive"|"intensive","state_key":string}|null,"state_value":string,"supersedes_ref":string}]}',
  "1. directory_refs: Pick 1..4 D<m> refs from Unopened directory lines with concrete instances, items, events, or status clues not yet in Candidate spans ([] only when none apply).",
  "2. followup_queries: Emit 0..2 concise <=8-word queries (distinct from prior queries, or []) ONLY when Candidate spans expose an unresolved intermediate referent, work, organization, event, or alias.",
  "3. observations: Include up to 12 refs from Candidate spans (subject_match='false' when only another speaker; realization_state='planned_or_hypothetical' for unexecuted plans; lowercase entity_slug when clear; optional effective_date YYYY-MM-DD, weekday 1..7 or name, recurrence_slot, numeric measure, state_value, or supersedes_ref 'C<j>' when updating an earlier ref)."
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

function toUtcMidnightIso(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return undefined;
  const y = Number(trimmed.slice(0, 4)), m = Number(trimmed.slice(5, 7)), d = Number(trimmed.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? `${trimmed}T00:00:00.000Z` : undefined;
}

function parseObservationMeasure(raw: unknown): ObservationMeasure | undefined {
  const rec = asPublicRecord(raw);
  if (rec === undefined || typeof rec.value !== "number" || !Number.isFinite(rec.value) || rec.value < 0) return undefined;
  const unit = typeof rec.unit === "string" ? rec.unit.trim() : "";
  if (unit.length === 0 || unit.length > 64 || (rec.kind !== "extensive" && rec.kind !== "intensive")) return undefined;
  const rawKey = typeof rec.state_key === "string" ? rec.state_key.trim() : "";
  const stateKey = rawKey.length > 0 && rawKey.length <= 256 ? rawKey : undefined;
  return { value: rec.value, unit, kind: rec.kind, ...(stateKey === undefined ? {} : { state_key: stateKey }) };
}

function buildSortAlignedBindings(
  identitySort: ObservationIdentitySort | undefined,
  slug: string | undefined,
  weekday: string | undefined,
  recurrenceSlot: string | undefined,
  stateKey: string | undefined
): Record<string, string> {
  const bindings: Record<string, string> = {};
  if (identitySort?.kind === "event_instance") {
    if (slug !== undefined) bindings.event_instance = slug;
  } else if (identitySort?.kind === "recurrence_slot" && identitySort.projection === "activity_slot") {
    if (slug !== undefined) bindings.activity = slug;
    const slot = recurrenceSlot ?? weekday;
    if (slot !== undefined) bindings.recurrence_slot = slot;
  } else if (identitySort === undefined || identitySort.kind === "entity") {
    if (slug !== undefined) bindings.entity = slug;
  }
  if (weekday !== undefined) bindings.weekday = weekday;
  if (stateKey !== undefined) bindings.state_key = stateKey;
  return bindings;
}

interface StagedProposal {
  readonly proposal: CallerObservationProposal;
  readonly rawSupersedesRef: string;
}

function parseObservationProposals(
  rawList: unknown, byRef: ReadonlyMap<string, CandidateSpanMenuEntry>, identitySort?: ObservationIdentitySort
): CallerObservationProposal[] {
  const isWeekdaySort = identitySort?.kind === "recurrence_slot" && identitySort.projection === "weekday";
  const staged: StagedProposal[] = [], refToIndex = new Map<string, number>(), seenRefs = new Set<string>();
  for (const rawObs of Array.isArray(rawList) ? rawList.slice(0, 12) : []) {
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
    const weekday = normalizeIsoWeekday(obs?.weekday);
    const recurrenceSlot = typeof obs?.recurrence_slot === "string" && ENTITY_SLUG_RE.test(obs.recurrence_slot.trim().toLowerCase())
      ? obs.recurrence_slot.trim().toLowerCase() : undefined;
    const effectiveAtIso = toUtcMidnightIso(obs?.effective_date);
    const measure = parseObservationMeasure(obs?.measure);
    const rawState = typeof obs?.state_value === "string" ? obs.state_value.trim() : "";
    const stateValue = rawState.length > 0 && rawState.length <= 256 ? rawState : undefined;
    const bindings = buildSortAlignedBindings(identitySort, slug, weekday, recurrenceSlot, measure?.state_key);
    const canonicalKey = slug ?? (isWeekdaySort ? weekday : undefined);
    const cand = CallerObservationProposalSchema.safeParse({
      observation_id: `prop-${staged.length + 1}`, mention_span_id: target.spanId,
      exposure_start_byte: target.startByte, exposure_end_byte: target.endByte,
      ...(target.deliveryId !== undefined && target.label !== undefined ? { delivery_id: target.deliveryId, label: target.label } : { source_target: target.sourceTarget }),
      subject_match: subj, category_match: cat, realization_state: real,
      ...(canonicalKey === undefined ? {} : { canonical_key: canonicalKey }),
      ...(Object.keys(bindings).length === 0 ? {} : { bindings }),
      ...(effectiveAtIso === undefined ? {} : { effective_at_iso: effectiveAtIso }),
      ...(measure === undefined ? {} : { measure }),
      ...(stateValue === undefined ? {} : { state_value: stateValue })
    });
    if (!cand.success) continue;
    refToIndex.set(ref, staged.length);
    staged.push({ proposal: cand.data, rawSupersedesRef: typeof obs?.supersedes_ref === "string" ? obs.supersedes_ref.trim().toUpperCase() : "" });
  }
  return resolveAcyclicSupersessions(staged, refToIndex);
}

function resolveAcyclicSupersessions(
  staged: readonly StagedProposal[], refToIndex: ReadonlyMap<string, number>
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
    const targetIdx = refToIndex.get(supRef);
    if (targetIdx === undefined || targetIdx === i || wouldCycle(i, targetIdx)) continue;
    const updated = CallerObservationProposalSchema.safeParse({ ...proposals[i]!, supersedes_observation_id: proposals[targetIdx]!.observation_id });
    if (!updated.success) continue;
    proposals[i] = updated.data;
    supersedesIdx.set(i, targetIdx);
  }
  return proposals;
}

/** Builds grounded observation proposals plus directory/followup selections via 1 bounded call. */
export async function buildTaskEvidenceProposals(input: Readonly<{
  question: string; questionDate: string; objective: TaskObjective; identitySort?: ObservationIdentitySort;
  priorQueries: readonly string[]; menu: readonly CandidateSpanMenuEntry[]; dirMenu: readonly UnopenedDirectoryMenuEntry[]; chat: QaChatFn;
}>): Promise<BuiltTaskEvidenceProposals> {
  const baseContract = { objective: input.objective, ...(input.identitySort === undefined ? {} : { identity_sort: input.identitySort }) };
  const fallback = (status: "empty" | "fallback"): BuiltTaskEvidenceProposals => ({
    request: CallerTaskEvidenceRequestSchema.parse({ mode: "select", max_observation_steps: MAX_TASK_EVIDENCE_OBSERVATION_STEPS, contract: baseContract }),
    status, count: 0, directoryRefs: [], followupQueries: []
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
    const proposals = parseObservationProposals(parsed.observations, byRef, input.identitySort);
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
