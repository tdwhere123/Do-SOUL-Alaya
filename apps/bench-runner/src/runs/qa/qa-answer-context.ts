import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { formatIsoWithUtcWeekday, normalizePublicQaPassages, type QaPublicPassage } from "./qa-session-passage-pack.js";

const MAX_EVIDENCE_SYNTHESIS_CHARS = 4_000;

export interface QaContextExposure { readonly objectId: string; readonly objectKind: string; readonly contentChars: number; readonly includedContentChars: number }
export interface QaMemberIndexLine { readonly label?: string; readonly date?: string | null; readonly line: string }
export interface QaObservedCountBounds { readonly min: number; readonly max: number; readonly bound_status?: string; readonly feasible_counts?: readonly number[] }
export interface QaTaskAnswerBounds { readonly min: number; readonly max: number | "unbounded"; readonly singleton_answer?: unknown }
export interface QaUnresolvedResiduals {
  readonly dropped_or_stale_observation_ids?: readonly string[]; readonly unopened_directory_labels?: readonly string[];
  readonly recoverable_observation_ids?: readonly string[]; readonly operand_gaps?: readonly unknown[];
  readonly rejected_observation_proposals?: readonly unknown[];
}
export interface QaPublicCalculationDisclosure {
  readonly scope_status?: string; readonly semantic_status?: string; readonly execution_status?: string;
  readonly execution_stop_reason?: string | null; readonly conditional_on_extraction?: boolean;
  readonly has_informative_bound?: boolean; readonly observed_count_bounds?: QaObservedCountBounds;
  readonly task_answer_bounds?: QaTaskAnswerBounds; readonly evidence_synthesis?: unknown; readonly unresolved?: QaUnresolvedResiduals;
}

export interface QaAnswerContextExtras {
  readonly memberIndex?: readonly QaMemberIndexLine[]; readonly calculation?: QaPublicCalculationDisclosure;
  readonly pinnedExcerpts?: readonly string[]; readonly alreadyConverged?: boolean;
  readonly questionDate?: string; readonly maxChars?: number;
}

const MS_PER_DAY = 86_400_000;
const DIALOGUE_SPEAKER_RE = /^User:\s*([^:\r\n]{1,32}):\s/u;

/** Parse an ISO-8601 instant or `YYYY-MM-DD` / `YYYY/MM/DD` prefix into UTC midnight milliseconds. */
export function parseUtcCalendarDayMs(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const utc = normalizeObservationInstantToUtc(trimmed);
  let y: number, m: number, d: number;
  if (utc !== undefined) {
    y = Number(utc.slice(0, 4)); m = Number(utc.slice(5, 7)); d = Number(utc.slice(8, 10));
  } else {
    const match = /^(\d{4})[-/](\d{2})[-/](\d{2})(?:\b|T)/u.exec(trimmed);
    if (match === null) return undefined;
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  }
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? ms : undefined;
}

export function resolveDialogueSpeaker(candidate: QaDeliveredCandidate): string | undefined {
  const rawSpeaker = typeof candidate.speaker === "string" && candidate.speaker.trim().length > 0 ? candidate.speaker.trim() : undefined;
  if (rawSpeaker === undefined || rawSpeaker.toLowerCase() === "user") {
    const match = DIALOGUE_SPEAKER_RE.exec(candidate.content);
    if (match !== null && match[1]!.trim().length > 0) return match[1]!.trim();
  }
  return rawSpeaker;
}

/** Format bracketed passage header parts (`Memory k` or custom handle, `recorded`, `delta_days`, `session`, `speaker`, `rank`). */
export function formatPassageHeaderParts(
  candidate: QaDeliveredCandidate, memoryNum: number, questionDayMs?: number, handleLabel = `Memory ${memoryNum}`
): string[] {
  const parts = [handleLabel];
  const formattedDate = formatIsoWithUtcWeekday(candidate.eventDate);
  if (formattedDate !== undefined && formattedDate.length > 0) parts.push(`recorded=${formattedDate}`);
  const eventDayMs = parseUtcCalendarDayMs(candidate.eventDate);
  if (questionDayMs !== undefined && eventDayMs !== undefined) {
    const delta = Math.round((questionDayMs - eventDayMs) / MS_PER_DAY);
    parts.push(`delta_days=${delta >= 0 ? `${delta}d_before_current` : `${-delta}d_after_current`}`);
  }
  if (typeof candidate.sessionId === "string" && candidate.sessionId.length > 0) parts.push(`session=${candidate.sessionId}`);
  const speaker = resolveDialogueSpeaker(candidate);
  if (speaker !== undefined && speaker.length > 0) parts.push(`speaker=${speaker}`);
  parts.push(`rank=${candidate.sourceRank ?? memoryNum}`);
  return parts;
}

function contextCap(): number {
  const raw = Number(process.env.ALAYA_BENCH_QA_CONTEXT_CHARS);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 60_000;
}

function stitchPassages(
  delivered: readonly QaDeliveredCandidate[], effectivePassageCap: number, questionDayMs?: number
): { readonly text: string; readonly exposures: QaContextExposure[]; readonly clipped: boolean } {
  const exposures: QaContextExposure[] = [];
  let text = "", clipped = false;
  for (const [index, candidate] of delivered.filter((item) => item.content.length > 0).entries()) {
    const header = `${text.length === 0 ? "" : "\n\n"}[${formatPassageHeaderParts(candidate, index + 1, questionDayMs).join(" | ")}]\n`;
    const remaining = Math.max(0, effectivePassageCap - (text.length + header.length));
    const includedContentChars = Math.min(candidate.content.length, remaining);
    if (includedContentChars < candidate.content.length) clipped = true;
    exposures.push({
      objectId: candidate.objectId, objectKind: candidate.objectKind ?? "memory_entry",
      contentChars: candidate.content.length, includedContentChars
    });
    if (remaining > 0) text += header + candidate.content.slice(0, remaining);
  }
  return { text, exposures, clipped };
}

function renderMemberIndex(memberIndex: readonly QaMemberIndexLine[]): string {
  if (memberIndex.length === 0) return "";
  return `[Member Index]\n${memberIndex.map((item, idx) => {
    const formatted = typeof item.date === "string" && item.date.length > 0 ? formatIsoWithUtcWeekday(item.date) : undefined;
    return `[${item.label ?? `M${idx + 1}`}${formatted ? ` | recorded=${formatted}` : ""}] ${item.line}`;
  }).join("\n")}`;
}
function assignedLine(key: string, value: unknown): string[] {
  return value === undefined ? [] : [`${key}=${typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : JSON.stringify(value)}`];
}

function renderCountBounds(bounds: QaObservedCountBounds | undefined): string[] {
  return bounds === undefined ? [] : [
    ...assignedLine("observed_count_bounds.min", bounds.min), ...assignedLine("observed_count_bounds.max", bounds.max),
    ...assignedLine("observed_count_bounds.bound_status", bounds.bound_status), ...assignedLine("observed_count_bounds.feasible_counts", bounds.feasible_counts)
  ];
}
function renderAnswerBounds(bounds: QaTaskAnswerBounds | undefined): string[] {
  return bounds === undefined ? [] : [
    ...assignedLine("task_answer_bounds.min", bounds.min), ...assignedLine("task_answer_bounds.max", bounds.max),
    ...assignedLine("task_answer_bounds.singleton_answer", bounds.singleton_answer)
  ];
}
function renderUnresolved(unresolved: QaUnresolvedResiduals | undefined): string[] {
  return unresolved === undefined ? [] : [
    ...assignedLine("unresolved.dropped_or_stale_observation_ids", unresolved.dropped_or_stale_observation_ids),
    ...assignedLine("unresolved.unopened_directory_labels", unresolved.unopened_directory_labels),
    ...assignedLine("unresolved.recoverable_observation_ids", unresolved.recoverable_observation_ids),
    ...assignedLine("unresolved.rejected_observation_proposals", unresolved.rejected_observation_proposals),
    ...assignedLine("unresolved.operand_gaps", unresolved.operand_gaps)
  ];
}
function renderEvidenceSynthesis(synthesis: unknown): string[] {
  if (synthesis === undefined) return [];
  const rec = asRecord(synthesis);
  if (rec === undefined) return assignedLine("evidence_synthesis", synthesis);
  const lines: string[] = [
    ...assignedLine("evidence_synthesis.confirmed_component_count", rec.confirmed_component_count),
    ...assignedLine("evidence_synthesis.candidate_unknown_component_count", rec.candidate_unknown_component_count)
  ];
  appendIdentityQuotientLines(lines, rec.identity_quotient);
  appendConfirmedComponentLines(lines, rec.confirmed_components);
  appendCandidateComponentLines(lines, rec.candidate_components);
  appendRelationalJoinLines(lines, rec.relational_join);
  appendExtensiveSumLines(lines, rec);
  appendTimelineLines(lines, rec.chronological_timeline, rec.confirmed_components);
  appendDateDeltaLines(lines, rec.consecutive_date_deltas, rec.span_days_earliest_to_latest);
  appendStateLines(lines, rec.intensive_state_resolutions, rec.latest_active_component);
  appendDisqualifiedLines(lines, rec.disqualified_mentions);
  if (lines.length === 0) {
    const { abstention_guard: _omitted, ...rest } = rec;
    return Object.keys(rest).length === 0 ? [] : assignedLine("evidence_synthesis", rest);
  }
  return boundSynthesisLines(lines, MAX_EVIDENCE_SYNTHESIS_CHARS);
}

function appendIdentityQuotientLines(lines: string[], rawIq: unknown): void {
  const iq = asRecord(rawIq);
  if (iq === undefined) return;
  const range = Array.isArray(iq.observed_count_range) ? iq.observed_count_range : [];
  const keys = Array.isArray(iq.witnessed) ? iq.witnessed.flatMap((w) => { const wr = asRecord(w); return typeof wr?.key === "string" ? [wr.key] : []; }) : [];
  const distinctPart = iq.sort === "recurrence_slot" && keys.some((k) => /^[1-7]$/u.test(k)) && range[0] !== undefined ? ` distinct_count=${String(range[0])}` : "";
  lines.push(`evidence_synthesis.identity_quotient: sort=${String(iq.sort ?? "")} range=[${String(range[0] ?? "")}, ${String(range[1] ?? "")}]${distinctPart} witnessed=[${keys.join(", ")}]`);
}

function formatMeasurePart(rawMeasure: unknown): string {
  const m = asRecord(rawMeasure);
  if (m === undefined || typeof m.value !== "number" || !Number.isFinite(m.value)) return "";
  return typeof m.unit === "string" && m.unit.length > 0 ? ` | measure=${m.value} ${m.unit}` : "";
}

function formatComponentLine(item: Record<string, unknown>, forceChatRecorded = false): string {
  const rawWhen = typeof item.effective_iso === "string" ? item.effective_iso
    : typeof item.recorded_at === "string" ? item.recorded_at : undefined;
  const when = formatIsoWithUtcWeekday(rawWhen) ?? "undated";
  const hasExplicitInterval = !forceChatRecorded && asRecord(item.resolved_interval) !== undefined;
  const speaker = typeof item.speaker === "string" && item.speaker.length > 0 ? item.speaker : "unknown";
  const key = String(item.canonical_key ?? item.component_id ?? "");
  const bEntries = Object.entries(asRecord(item.bindings) ?? {}).filter(([, v]) => typeof v === "string" && v.length > 0);
  const bindingsPart = bEntries.length > 0 ? ` | bindings=${bEntries.map(([k, v]) => `${k}=${String(v)}`).join(",")}` : "";
  return `  - [key=${key} | ${hasExplicitInterval ? `event_date=${when}` : `chat_recorded=${when}`} | speaker=${speaker}${formatMeasurePart(item.measure)}${bindingsPart}]: "${String(item.representative_quote ?? "")}"`;
}

function appendConfirmedComponentLines(lines: string[], rawComponents: unknown): void {
  if (!Array.isArray(rawComponents) || rawComponents.length === 0) return;
  lines.push("evidence_synthesis.confirmed_components:");
  for (const rawItem of rawComponents.slice(0, 20)) {
    const item = asRecord(rawItem);
    if (item !== undefined) lines.push(formatComponentLine(item));
  }
}

function appendCandidateComponentLines(lines: string[], rawCandidates: unknown): void {
  if (!Array.isArray(rawCandidates) || rawCandidates.length === 0) return;
  lines.push("evidence_synthesis.candidate_components:");
  for (const rawItem of rawCandidates.slice(0, 12)) {
    const item = asRecord(rawItem);
    if (item !== undefined) lines.push(formatComponentLine(item, true));
  }
}

function appendRelationalJoinLines(lines: string[], rawJoin: unknown): void {
  const rj = asRecord(rawJoin);
  if (rj === undefined) return;
  const joined = Array.isArray(rj.joined_bindings) ? rj.joined_bindings : [];
  const partial = Array.isArray(rj.partial_bindings) ? rj.partial_bindings : [];
  const sat = Array.isArray(rj.goal_satisfaction) ? rj.goal_satisfaction : [];
  const delta = typeof rj.goal_pair_day_delta === "number" && Number.isFinite(rj.goal_pair_day_delta) ? rj.goal_pair_day_delta : null;
  const range = Array.isArray(rj.goal_pair_day_range) ? rj.goal_pair_day_range : null;
  if (joined.length === 0 && partial.length === 0 && delta === null && range === null) return;
  if (joined.length > 0) lines.push(`evidence_synthesis.relational_join.joined_bindings=${JSON.stringify(joined)}`);
  else if (partial.length > 0) {
    lines.push("evidence_synthesis.relational_join.joined_bindings=[]");
    lines.push(`evidence_synthesis.relational_join.partial_bindings=${JSON.stringify(partial.slice(0, 8))}`);
    if (sat.length > 0) lines.push(`evidence_synthesis.relational_join.goal_satisfaction=${JSON.stringify(sat)}`);
  }
  if (delta !== null) lines.push(`evidence_synthesis.relational_join.goal_pair_day_delta=${delta}`);
  if (range !== null) lines.push(`evidence_synthesis.relational_join.goal_pair_day_range=${JSON.stringify(range)}`);
}

function appendExtensiveSumLines(lines: string[], rec: Record<string, unknown>): void {
  if (Array.isArray(rec.extensive_sums) && rec.extensive_sums.length > 0) {
    lines.push("evidence_synthesis.extensive_sums:");
    for (const rawSum of rec.extensive_sums) {
      const s = asRecord(rawSum);
      if (s === undefined) continue;
      const stateKey = typeof s.state_key === "string" ? ` (${s.state_key})` : "";
      const terms = Array.isArray(s.terms) ? s.terms.flatMap((t) => { const tr = asRecord(t); return tr ? [`${String(tr.canonical_key ?? tr.component_id ?? "")}=${String(tr.value ?? "")}`] : []; }).join(", ") : "";
      lines.push(`  - ${String(s.unit ?? "")}${stateKey}: total=${String(s.total ?? "null")} bounds=[${String(s.lower_bound ?? "")}, ${String(s.upper_bound ?? "")}]${terms.length > 0 ? ` terms=[${terms}]` : ""}`);
    }
  }
  if (typeof rec.numeric_component_sum === "number") lines.push(`evidence_synthesis.numeric_component_sum=${rec.numeric_component_sum}`);
  if (Array.isArray(rec.numeric_component_terms) && rec.numeric_component_terms.length > 0) {
    const terms = rec.numeric_component_terms.flatMap((t) => { const tr = asRecord(t); return tr ? [`${String(tr.canonical_key ?? "")}=${String(tr.value ?? "")}`] : []; }).join(", ");
    if (terms.length > 0) lines.push(`evidence_synthesis.numeric_component_terms=[${terms}]`);
  }
}

function appendTimelineLines(lines: string[], timeline: unknown, confirmedComponents?: unknown): void {
  if (!Array.isArray(timeline) || timeline.length === 0) return;
  const hasExplicit = timeline.some((raw) => asRecord(asRecord(raw)?.resolved_interval) !== undefined);
  const datedCount = Array.isArray(confirmedComponents) ? confirmedComponents.filter((raw) => { const r = asRecord(raw); return typeof r?.effective_iso === "string" && r.effective_iso.length > 0; }).length : 0;
  if (!hasExplicit && datedCount < 2) return;
  lines.push("evidence_synthesis.chronological_timeline:");
  for (const rawItem of timeline.slice(0, 24)) {
    const item = asRecord(rawItem);
    if (item === undefined) continue;
    const when = formatIsoWithUtcWeekday(typeof item.effective_iso === "string" ? item.effective_iso : undefined) ?? "undated";
    const speaker = typeof item.speaker === "string" && item.speaker.length > 0 ? item.speaker : "unknown";
    lines.push(`  - [${asRecord(item.resolved_interval) ? `event_date=${when}` : `chat_recorded=${when}`} | speaker=${speaker} | key=${String(item.canonical_key ?? item.component_id ?? "")} | qual=${String(item.qualification ?? "unknown")}]: "${String(item.representative_quote ?? "")}"`);
  }
}

function appendDateDeltaLines(lines: string[], deltas: unknown, spanDays: unknown): void {
  if (Array.isArray(deltas) && deltas.length > 0) {
    lines.push("evidence_synthesis.consecutive_date_deltas:");
    for (const rawDelta of deltas) {
      const d = asRecord(rawDelta);
      if (d === undefined) continue;
      const eDate = typeof d.earlier_date === "string" ? (formatIsoWithUtcWeekday(d.earlier_date) ?? d.earlier_date) : "";
      const lDate = typeof d.later_date === "string" ? (formatIsoWithUtcWeekday(d.later_date) ?? d.later_date) : "";
      lines.push(`  - ${String(d.earlier_key ?? "")} (${eDate}) -> ${String(d.later_key ?? "")} (${lDate}): ${String(d.exact_days ?? "")} days`);
    }
  }
  if (typeof spanDays === "number" && Number.isFinite(spanDays)) lines.push(`evidence_synthesis.span_days_earliest_to_latest=${spanDays}`);
}

function appendStateLines(lines: string[], resolutions: unknown, latestRaw: unknown): void {
  if (Array.isArray(resolutions) && resolutions.length > 0) {
    lines.push("evidence_synthesis.intensive_state_resolutions:");
    for (const rawRes of resolutions) {
      const r = asRecord(rawRes);
      if (r === undefined) continue;
      const when = formatIsoWithUtcWeekday(typeof r.effective_iso === "string" ? r.effective_iso : undefined) ?? "undated";
      const unit = typeof r.unit === "string" && r.unit.length > 0 ? ` ${r.unit}` : "";
      lines.push(`  - ${String(r.state_key ?? "")}=${String(r.value ?? "")}${unit} (${String(r.status ?? "")}, ${when}): "${String(r.representative_quote ?? "")}"`);
    }
  }
  const latest = asRecord(latestRaw);
  if (latest !== undefined) {
    const when = formatIsoWithUtcWeekday(typeof latest.effective_iso === "string" ? latest.effective_iso : undefined) ?? "undated";
    const speaker = typeof latest.speaker === "string" && latest.speaker.length > 0 ? latest.speaker : "unknown";
    lines.push(`evidence_synthesis.latest_active_component=[${when} | speaker=${speaker} | key=${String(latest.canonical_key ?? latest.component_id ?? "")}]: "${String(latest.representative_quote ?? "")}"`);
  }
}

function appendDisqualifiedLines(lines: string[], disqualified: unknown): void {
  if (!Array.isArray(disqualified) || disqualified.length === 0) return;
  lines.push("evidence_synthesis.disqualified_mentions:");
  for (const rawItem of disqualified.slice(0, 10)) {
    const item = asRecord(rawItem);
    if (item === undefined) continue;
    const speaker = typeof item.speaker === "string" && item.speaker.length > 0 ? item.speaker : "unknown";
    lines.push(`  - [disqualified: ${String(item.reason ?? "")} | speaker=${speaker}]: "${String(item.verbatim_quote ?? "")}"`);
  }
}

function boundSynthesisLines(lines: readonly string[], maxChars: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const added = line.length + (out.length === 0 ? 0 : 1);
    if (used + added > maxChars) {
      if (used + 4 <= maxChars) out.push("...");
      break;
    }
    out.push(line);
    used += added;
  }
  return out;
}

function renderCalculation(calculation: QaPublicCalculationDisclosure | undefined): string {
  if (calculation === undefined) return "";
  const lines = [
    ...(calculation.scope_status !== "exhausted_under_contract"
      ? ["scope=open_partial: verified subset — combine with any additional qualifying facts directly attested in Memories below"]
      : []),
    ...assignedLine("scope_status", calculation.scope_status), ...assignedLine("semantic_status", calculation.semantic_status),
    ...assignedLine("execution_status", calculation.execution_status), ...assignedLine("execution_stop_reason", calculation.execution_stop_reason),
    ...assignedLine("conditional_on_extraction", calculation.conditional_on_extraction), ...assignedLine("has_informative_bound", calculation.has_informative_bound),
    ...renderCountBounds(calculation.observed_count_bounds), ...renderAnswerBounds(calculation.task_answer_bounds),
    ...renderEvidenceSynthesis(calculation.evidence_synthesis), ...renderUnresolved(calculation.unresolved)
  ];
  return lines.length === 0 ? "" : `[Public calculation]\n${lines.join("\n")}`;
}

function renderPinnedExcerpts(lines: readonly string[]): string {
  if (lines.length === 0) return "";
  const body = boundSynthesisLines(lines.slice(0, 48), 6_470).join("\n");
  return body.length === 0 ? "" : `[Pinned Verbatim Excerpts]\n${body}`;
}

function appendSection(base: string, section: string): string {
  return section.length === 0 ? base : base.length > 0 ? `${base}\n\n${section}` : section;
}

function filterPinnedExcerptsForExposures(
  pinnedExcerpts: readonly string[],
  nonEmpty: readonly QaDeliveredCandidate[],
  exposures: readonly QaContextExposure[]
): string[] {
  return pinnedExcerpts.filter((line) => {
    const m = /^(?:-\s*)?\[Memory\s+(\d+)\b/u.exec(line);
    if (m === null) return true;
    const idx = Number(m[1]) - 1;
    if (idx < 0 || idx >= exposures.length) return false;
    const exp = exposures[idx]!;
    if (exp.includedContentChars <= 0) return false;
    if (exp.includedContentChars < exp.contentChars) {
      const closeBracket = line.indexOf("]");
      const openQ = line.indexOf('"', Math.max(0, closeBracket));
      const closeQ = line.lastIndexOf('"');
      if (openQ >= 0 && closeQ > openQ) {
        const snippet = line.slice(openQ + 1, closeQ).replace(/^\.{3}|(?:\.{3})$/gu, "").replace(/\s+/gu, " ").trim();
        if (snippet.length > 0) {
          const renderedPrefix = nonEmpty[idx]!.content.slice(0, exp.includedContentChars).replace(/\s+/gu, " ");
          if (!renderedPrefix.includes(snippet)) return false;
        }
      }
    }
    return true;
  });
}

/** Record the exact selected content exposed after applying the prompt cap. */
export function buildQaAnswerContextReceipt(delivered: readonly QaDeliveredCandidate[], extras: QaAnswerContextExtras = {}) {
  const cap = extras.maxChars !== undefined && extras.maxChars > 0 ? Math.min(contextCap(), Math.floor(extras.maxChars)) : contextCap();
  const questionDayMs = parseUtcCalendarDayMs(extras.questionDate);
  const prefixSection = renderCalculation(extras.calculation);
  const suffixSection = appendSection(renderPinnedExcerpts(extras.pinnedExcerpts ?? []), renderMemberIndex(extras.memberIndex ?? []));
  const prefixLen = prefixSection.length > 0 ? prefixSection.length + 2 : 0;
  const suffixLen = suffixSection.length > 0 ? suffixSection.length + 2 : 0;
  const reservedOverhead = prefixLen + suffixLen;
  const passageBudget = cap >= 8_000 ? Math.max(2_000, cap - reservedOverhead) : Math.max(0, cap - reservedOverhead);
  const nonEmpty = delivered.filter((item) => item.content.length > 0);
  const { text, exposures, clipped: passagesClipped } = stitchPassages(nonEmpty, Math.min(passageBudget, Math.max(0, cap - prefixLen)), questionDayMs);
  const validPinnedExcerpts = filterPinnedExcerptsForExposures(extras.pinnedExcerpts ?? [], nonEmpty, exposures);
  const filteredSuffixSection = appendSection(renderPinnedExcerpts(validPinnedExcerpts), renderMemberIndex(extras.memberIndex ?? []));
  const combined = appendSection(appendSection(prefixSection, text), filteredSuffixSection);
  const context = combined.slice(0, cap);
  const calculationDisclosed = prefixSection.length > 0 && context.length >= prefixSection.length && context.startsWith("[Public calculation]");
  return { context, exposures, clipped: passagesClipped || combined.length > cap, calculationDisclosed };
}

export function buildQaAnswerContext(delivered: readonly QaDeliveredCandidate[]): string {
  return buildQaAnswerContextReceipt(delivered).context;
}

export function formatPublicRecallContext(delivered: readonly QaPublicPassage[], extras: QaAnswerContextExtras = {}) {
  const receipt = buildQaAnswerContextReceipt(normalizePublicQaPassages(delivered), extras);
  return { context: receipt.context, contextChars: receipt.context.length, clipped: receipt.clipped };
}

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
const optionalString = (record: Record<string, unknown>, key: string): string | undefined =>
  typeof record[key] === "string" ? (record[key] as string) : undefined;
const optionalBoolean = (record: Record<string, unknown>, key: string): boolean | undefined =>
  typeof record[key] === "boolean" ? (record[key] as boolean) : undefined;
const optionalNumber = (record: Record<string, unknown>, key: string): number | undefined =>
  typeof record[key] === "number" && Number.isFinite(record[key]) ? (record[key] as number) : undefined;
const optionalStringList = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
const optionalNumberList = (value: unknown): readonly number[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === "number" && Number.isFinite(item)) ? value : undefined;

function readCountBounds(value: unknown): QaObservedCountBounds | undefined {
  const r = asRecord(value), min = r && optionalNumber(r, "min"), max = r && optionalNumber(r, "max");
  if (r === undefined || min === undefined || max === undefined) return undefined;
  const boundStatus = optionalString(r, "bound_status"), feasible = optionalNumberList(r.feasible_counts);
  return { min, max, ...(boundStatus === undefined ? {} : { bound_status: boundStatus }), ...(feasible === undefined ? {} : { feasible_counts: feasible }) };
}
function readAnswerBounds(value: unknown): QaTaskAnswerBounds | undefined {
  const r = asRecord(value), min = r && optionalNumber(r, "min");
  const max = r === undefined ? undefined : r.max === "unbounded" ? "unbounded" : optionalNumber(r, "max");
  return min === undefined || max === undefined ? undefined : { min, max, ...(r!.singleton_answer === undefined ? {} : { singleton_answer: r!.singleton_answer }) };
}
function readUnresolved(record: Record<string, unknown>): QaUnresolvedResiduals | undefined {
  const dropped = optionalStringList(record.dropped_or_stale_observation_ids), unopened = optionalStringList(record.unopened_directory_labels);
  const recoverable = optionalStringList(record.recoverable_observation_ids);
  const rejected = Array.isArray(record.rejected_observation_proposals) && record.rejected_observation_proposals.length > 0
    ? record.rejected_observation_proposals : undefined;
  const gaps = Array.isArray(record.unresolved_residuals) && record.unresolved_residuals.length > 0 ? record.unresolved_residuals : undefined;
  if (dropped === undefined && unopened === undefined && recoverable === undefined && gaps === undefined && rejected === undefined) return undefined;
  return {
    ...(dropped === undefined ? {} : { dropped_or_stale_observation_ids: dropped }),
    ...(unopened === undefined ? {} : { unopened_directory_labels: unopened }),
    ...(recoverable === undefined ? {} : { recoverable_observation_ids: recoverable }),
    ...(rejected === undefined ? {} : { rejected_observation_proposals: rejected }),
    ...(gaps === undefined ? {} : { operand_gaps: gaps })
  };
}

/** Copy present public calculation/scope/residual fields; omit when none are attached. */
export function readPublicCalculationDisclosure(value: unknown): QaPublicCalculationDisclosure | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const scopeStatus = optionalString(record, "scope_status"), semanticStatus = optionalString(record, "semantic_status");
  const executionStatus = optionalString(record, "execution_status");
  const stopReason = record.execution_stop_reason === null ? null : optionalString(record, "execution_stop_reason");
  const conditionalOnExtraction = optionalBoolean(record, "conditional_on_extraction"), informative = optionalBoolean(record, "has_informative_bound");
  const observed = readCountBounds(record.observed_count_bounds), answers = readAnswerBounds(record.task_answer_bounds);
  const synthesis = asRecord(record.evidence_synthesis), unresolved = readUnresolved(record);
  const calculation: QaPublicCalculationDisclosure = {
    ...(scopeStatus === undefined ? {} : { scope_status: scopeStatus }), ...(semanticStatus === undefined ? {} : { semantic_status: semanticStatus }),
    ...(executionStatus === undefined ? {} : { execution_status: executionStatus }), ...(stopReason === undefined ? {} : { execution_stop_reason: stopReason }),
    ...(conditionalOnExtraction === undefined ? {} : { conditional_on_extraction: conditionalOnExtraction }),
    ...(informative === undefined ? {} : { has_informative_bound: informative }),
    ...(observed === undefined ? {} : { observed_count_bounds: observed }), ...(answers === undefined ? {} : { task_answer_bounds: answers }),
    ...(synthesis === undefined ? {} : { evidence_synthesis: synthesis }), ...(unresolved === undefined ? {} : { unresolved })
  };
  return Object.keys(calculation).length === 0 ? undefined : calculation;
}

function readMemberIndex(value: unknown): QaMemberIndexLine[] | undefined {
  const lines = Array.isArray(value) ? value.flatMap((item) => {
    const r = asRecord(item);
    return r !== undefined && typeof r.line === "string"
      ? [{ line: r.line, ...(typeof r.label === "string" ? { label: r.label } : {}), ...(r.date === null || typeof r.date === "string" ? { date: r.date } : {}) }]
      : [];
  }) : [];
  return lines.length === 0 ? undefined : lines;
}

/** Pull optional public member_index and task_delivery_receipt fields from a recall response. */
export function publicRecallReaderExtras(recallResult: unknown): QaAnswerContextExtras {
  const record = asRecord(recallResult);
  if (record === undefined) return {};
  const calculation = readPublicCalculationDisclosure(record.task_delivery_receipt ?? asRecord(record.execution_receipt)?.task_delivery_receipt);
  const memberIndex = readMemberIndex(record.member_index ?? record.directory);
  return { ...(memberIndex === undefined ? {} : { memberIndex }), ...(calculation === undefined ? {} : { calculation }) };
}

/** Exposes Core's verified calculation under closed scope, or payload-relative grounded synthesis under open scope. */
export function selectReaderCalculationDisclosure(recallResult: unknown): QaPublicCalculationDisclosure | undefined {
  const base = publicRecallReaderExtras(recallResult).calculation;
  if (base === undefined) return undefined;
  if (base.scope_status === "exhausted_under_contract") return base;
  if (base.scope_status !== "open") return undefined;
  const syn = asRecord(base.evidence_synthesis);
  const hasGrounded = syn?.has_any_non_disqualified_evidence === true || (Array.isArray(syn?.disqualified_mentions) && syn.disqualified_mentions.length > 0);
  if (!hasGrounded) return undefined;
  const { abstention_guard: _omittedGuard, ...synRest } = syn!;
  const sanitizeStates = (arr: unknown[]) => arr.map((item) => { const r = asRecord(item); return r?.status === "certified" ? { ...r, status: "unique_observed" } : item; });
  const sanitizeSums = (arr: unknown[]) => arr.map((item) => {
    const s = asRecord(item);
    return s !== undefined && (s.certified_complete === true || (s.total !== undefined && s.total !== null)) ? { ...s, total: null, certified_complete: false } : item;
  });
  return {
    ...base, scope_status: "open",
    ...(base.semantic_status === "certified_complete" ? { semantic_status: "partial_with_bounds" } : {}),
    ...(base.task_answer_bounds === undefined ? {} : { task_answer_bounds: { min: base.task_answer_bounds.min, max: "unbounded" as const } }),
    evidence_synthesis: {
      ...synRest,
      ...(synRest.semantic_status === "certified_complete" ? { semantic_status: "partial_with_bounds" } : {}),
      ...(Array.isArray(synRest.intensive_state_resolutions) ? { intensive_state_resolutions: sanitizeStates(synRest.intensive_state_resolutions) } : {}),
      ...(Array.isArray(synRest.extensive_sums) ? { extensive_sums: sanitizeSums(synRest.extensive_sums) } : {})
    }
  };
}
