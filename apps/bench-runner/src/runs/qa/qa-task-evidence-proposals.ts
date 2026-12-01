import {
  CallerDifferenceEdgeProposalSchema, CallerEqualityEdgeProposalSchema, CallerObservationProposalSchema,
  CallerTaskEvidenceRequestSchema,
  type CallerDifferenceEdgeProposal, type CallerEqualityEdgeProposal, type CallerObservationProposal,
  type CallerTaskEvidenceRequest, type ObservationIdentitySort, type ObservationMeasure, type TaskObjective
} from "@do-soul/alaya-protocol";
import type { QaChatFn } from "./qa-chat.js";
import type { CandidateSpanMenuEntry, UnopenedDirectoryMenuEntry } from "./qa-navigator-pack.js";
import { asPublicRecord } from "./qa-public-recall.js";

export const MAX_TASK_EVIDENCE_OBSERVATION_STEPS = 4;
const MAX_DIRECTORY_LABELS = 4;
const MAX_FOLLOWUP_QUERIES = 2;
const MAX_EDGE_PROPOSALS = 64;
const DIRECTORY_REF_RE = /^D\d{2,4}$/u;
const ENTITY_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/u;
const OBS_REF_RE = /^C\d{1,4}$/u;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const WEEKDAYS = new Set(["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]);

const PROPOSAL_GROUNDING_SYSTEM = [
  "Select unopened directory refs [D01..Dm], optional followup_queries, and candidate span handles [C01..Ck] relevant to Question.",
  "Return ONE JSON object only:",
  '{"directory_refs":[string],"followup_queries":[string],"observations":[{"ref":"C01","subject_match":"true"|"false"|"unknown","category_match":"true"|"false"|"unknown","realization_state":"realized_current"|"realized_historical"|"planned_or_hypothetical"|"unknown","entity_slug":string,"effective_date":string,"weekday":string,"measure":{"value":number,"unit":string,"kind":"extensive"|"intensive","state_key":string}|null,"state_value":string,"supersedes_ref":string}]}',
  "1. directory_refs: Pick 1..4 D<m> refs from Unopened directory lines with concrete instances, items, events, or status clues not yet in Candidate spans ([] only when none apply).",
  "2. followup_queries: Emit 0..2 concise <=8-word queries (distinct from prior queries, or []) ONLY when Candidate spans expose an unresolved intermediate referent, work, organization, event, or alias.",
  "3. observations: Include up to 12 refs from Candidate spans (subject_match='false' when only another speaker; realization_state='planned_or_hypothetical' for unexecuted plans; lowercase entity_slug when clear; optional effective_date YYYY-MM-DD, weekday monday..sunday, numeric measure, state_value, or supersedes_ref 'C<j>' when updating an earlier ref)."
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
    const rawWeekday = typeof obs?.weekday === "string" ? obs.weekday.trim().toLowerCase() : "";
    const weekday = WEEKDAYS.has(rawWeekday) ? rawWeekday : undefined;
    const effectiveAtIso = toUtcMidnightIso(obs?.effective_date);
    const measure = parseObservationMeasure(obs?.measure);
    const rawState = typeof obs?.state_value === "string" ? obs.state_value.trim() : "";
    const stateValue = rawState.length > 0 && rawState.length <= 256 ? rawState : undefined;
    const bindings: Record<string, string> = {};
    if (slug !== undefined) bindings.entity = slug;
    if (weekday !== undefined) bindings.weekday = weekday;
    if (measure?.state_key !== undefined) bindings.state_key = measure.state_key;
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

function synthesizeEdgeProposals(proposals: readonly CallerObservationProposal[]): {
  readonly equalityProposals: CallerEqualityEdgeProposal[];
  readonly differenceProposals: CallerDifferenceEdgeProposal[];
} {
  const superseding = new Map<string, string>();
  for (const p of proposals) if (p.supersedes_observation_id !== undefined) superseding.set(p.observation_id, p.supersedes_observation_id);
  const inSupersessionChain = (a: string, b: string): boolean => {
    for (const [start, goal] of [[a, b], [b, a]] as const) {
      const seen = new Set<string>([start]);
      for (let cur = superseding.get(start); cur !== undefined && !seen.has(cur); cur = superseding.get(cur)) {
        if (cur === goal) return true;
        seen.add(cur);
      }
    }
    return false;
  };
  const isConfirmedRealized = (p: CallerObservationProposal): boolean => p.realization_state === "realized_current" || p.realization_state === "realized_historical";
  const eligible = proposals.filter((p) =>
    p.subject_match === "true" && p.category_match === "true" &&
    p.realization_state !== "planned_or_hypothetical" && typeof p.canonical_key === "string" && p.canonical_key.length > 0
  );
  const equalityProposals: CallerEqualityEdgeProposal[] = [], differenceProposals: CallerDifferenceEdgeProposal[] = [];
  for (let i = 0; i < eligible.length; i += 1) {
    const left = eligible[i]!;
    for (let j = i + 1; j < eligible.length; j += 1) {
      const right = eligible[j]!;
      if (inSupersessionChain(left.observation_id, right.observation_id)) continue;
      if (left.canonical_key === right.canonical_key) {
        if (equalityProposals.length < MAX_EDGE_PROPOSALS) {
          equalityProposals.push(CallerEqualityEdgeProposalSchema.parse({
            edge_id: `eq-${equalityProposals.length + 1}`, left_observation_id: left.observation_id,
            right_observation_id: right.observation_id, epistemic_status: "structural_exact"
          }));
        }
      } else if (differenceProposals.length < MAX_EDGE_PROPOSALS && isConfirmedRealized(left) && isConfirmedRealized(right)) {
        differenceProposals.push(CallerDifferenceEdgeProposalSchema.parse({
          edge_id: `diff-${differenceProposals.length + 1}`, left_observation_id: left.observation_id,
          right_observation_id: right.observation_id, epistemic_status: "structural_exact", reason: "distinct canonical_key"
        }));
      }
    }
  }
  return { equalityProposals, differenceProposals };
}

/** Builds grounded observation, equality, and difference proposals plus directory/followup selections via 1 bounded call. */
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
    const { equalityProposals, differenceProposals } = synthesizeEdgeProposals(proposals);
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
        ...(equalityProposals.length === 0 ? {} : { equality_proposals: equalityProposals }),
        ...(differenceProposals.length === 0 ? {} : { difference_proposals: differenceProposals })
      }),
      status: proposals.length > 0 ? "ok" : "empty", count: proposals.length, directoryRefs, followupQueries
    };
  } catch { return fallback("fallback"); }
}
