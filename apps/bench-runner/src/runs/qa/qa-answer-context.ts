import { normalizeObservationInstantToUtc } from "@do-soul/alaya-protocol";
import type { QaDeliveredCandidate } from "./qa-harness.js";
import { formatIsoWithUtcWeekday, normalizePublicQaPassages, type QaPublicPassage } from "./qa-session-passage-pack.js";
import {
  attachReceiptProofBundle, clampHighSurrogateBoundary, collectVisibleIntervalsFromExposures,
  getCalculationProofBundle, readPublicCalculationDisclosure, readReaderTaskReceipt, selectReaderCalculationDisclosure,
  verifyAndFilterCalculationForVisibleBytes, type QaObservedCountBounds, type QaPublicCalculationDisclosure,
  type QaTaskAnswerBounds, type QaUnresolvedResiduals
} from "./qa-visible-calculation.js";

export {
  readPublicCalculationDisclosure, selectReaderCalculationDisclosure,
  type QaObservedCountBounds, type QaPublicCalculationDisclosure, type QaTaskAnswerBounds, type QaUnresolvedResiduals
};

export interface QaContextExposure { readonly objectId: string; readonly objectKind: string; readonly contentChars: number; readonly includedContentChars: number }
export interface QaMemberIndexLine { readonly label?: string; readonly deliveryId?: string; readonly date?: string | null; readonly line: string }
export interface QaAnswerContextExtras {
  readonly memberIndex?: readonly QaMemberIndexLine[]; readonly calculation?: QaPublicCalculationDisclosure;
  readonly pinnedExcerpts?: readonly string[]; readonly alreadyConverged?: boolean;
  readonly questionDate?: string; readonly maxChars?: number;
}

const MS_PER_DAY = 86_400_000, MAX_EVIDENCE_SYNTHESIS_CHARS = 4_000;
const DIALOGUE_SPEAKER_RE = /^User:\s*([^:\r\n]{1,32}):\s/u;
const asRecord = (v: unknown): Record<string, unknown> | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const assignedLine = (key: string, v: unknown): string[] =>
  v === undefined ? [] : [`${key}=${typeof v === "string" || typeof v === "number" || typeof v === "boolean" ? String(v) : JSON.stringify(v)}`];

function boundSynthesisLines(lines: readonly string[], maxChars: number): string[] {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const added = line.length + (out.length === 0 ? 0 : 1);
    if (used + added > maxChars) { if (used + 4 <= maxChars) out.push("..."); break; }
    out.push(line); used += added;
  }
  return out;
}

/** Parse an ISO-8601 instant or `YYYY-MM-DD` / `YYYY/MM/DD` prefix into UTC midnight milliseconds. */
export function parseUtcCalendarDayMs(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const utc = normalizeObservationInstantToUtc(trimmed);
  let y: number, m: number, d: number;
  if (utc !== undefined) { y = Number(utc.slice(0, 4)); m = Number(utc.slice(5, 7)); d = Number(utc.slice(8, 10)); }
  else {
    const match = /^(\d{4})[-/](\d{2})[-/](\d{2})(?:\b|T)/u.exec(trimmed);
    if (match === null) return undefined;
    y = Number(match[1]); m = Number(match[2]); d = Number(match[3]);
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.getTime() : undefined;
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
  const parts = [handleLabel], formattedDate = formatIsoWithUtcWeekday(candidate.eventDate);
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
): { readonly text: string; readonly exposures: QaContextExposure[]; readonly contentStarts: number[]; readonly clipped: boolean } {
  const exposures: QaContextExposure[] = [], contentStarts: number[] = [];
  let text = "", clipped = false;
  for (const [index, candidate] of delivered.entries()) {
    const header = `${text.length === 0 ? "" : "\n\n"}[${formatPassageHeaderParts(candidate, index + 1, questionDayMs).join(" | ")}]\n`;
    const remaining = Math.max(0, effectivePassageCap - (text.length + header.length));
    const includedContentChars = clampHighSurrogateBoundary(candidate.content, Math.min(candidate.content.length, remaining), "floor");
    if (includedContentChars < candidate.content.length) clipped = true;
    contentStarts.push(text.length + header.length);
    exposures.push({ objectId: candidate.objectId, objectKind: candidate.objectKind ?? "memory_entry", contentChars: candidate.content.length, includedContentChars });
    if (includedContentChars > 0) text += header + candidate.content.slice(0, includedContentChars);
  }
  return { text, exposures, contentStarts, clipped };
}

function formatComponentLine(item: Record<string, unknown>, forceChat = false): string {
  const rawWhen = typeof item.effective_iso === "string" ? item.effective_iso : typeof item.recorded_at === "string" ? item.recorded_at : undefined;
  const when = formatIsoWithUtcWeekday(rawWhen) ?? "undated";
  const speaker = typeof item.speaker === "string" && item.speaker.length > 0 ? item.speaker : "unknown";
  const m = asRecord(item.measure);
  const measurePart = m && typeof m.value === "number" && Number.isFinite(m.value) && typeof m.unit === "string" && m.unit.length > 0 ? ` | measure=${m.value} ${m.unit}` : "";
  const bEntries = Object.entries(asRecord(item.bindings) ?? {}).filter(([, v]) => typeof v === "string" && v.length > 0);
  const bindingsPart = bEntries.length > 0 ? ` | bindings=${bEntries.map(([k, v]) => `${k}=${String(v)}`).join(",")}` : "";
  return `  - [key=${String(item.canonical_key ?? item.component_id ?? "")} | ${!forceChat && asRecord(item.resolved_interval) !== undefined ? `event_date=${when}` : `chat_recorded=${when}`} | speaker=${speaker}${measurePart}${bindingsPart}]: "${String(item.representative_quote ?? "")}"`;
}

function appendRelationalJoinLines(rj: Record<string, unknown>, lines: string[]): void {
  const joined = Array.isArray(rj.joined_bindings) ? rj.joined_bindings : [], partial = Array.isArray(rj.partial_bindings) ? rj.partial_bindings : [], sat = Array.isArray(rj.goal_satisfaction) ? rj.goal_satisfaction : [];
  const delta = typeof rj.goal_pair_day_delta === "number" && Number.isFinite(rj.goal_pair_day_delta) ? rj.goal_pair_day_delta : null;
  const range = Array.isArray(rj.goal_pair_day_range) ? rj.goal_pair_day_range : null;
  const alts = Array.isArray(rj.conditional_endpoint_alternatives) ? rj.conditional_endpoint_alternatives : [];
  if (joined.length > 0) lines.push(`evidence_synthesis.relational_join.joined_bindings=${JSON.stringify(joined)}`);
  else if (partial.length > 0) {
    lines.push("evidence_synthesis.relational_join.joined_bindings=[]", `evidence_synthesis.relational_join.partial_bindings=${JSON.stringify(partial.slice(0, 8))}`);
    if (sat.length > 0) lines.push(`evidence_synthesis.relational_join.goal_satisfaction=${JSON.stringify(sat)}`);
  }
  if (delta !== null) lines.push(`evidence_synthesis.relational_join.goal_pair_day_delta=${delta}`);
  if (range !== null) lines.push(`evidence_synthesis.relational_join.goal_pair_day_range=${JSON.stringify(range)}`);
  if (alts.length > 0) lines.push(`evidence_synthesis.relational_join.conditional_endpoint_alternatives=${JSON.stringify(alts.slice(0, 6))}`);
}

function renderEvidenceSynthesis(synthesis: unknown, isOpenPartial = false): string[] {
  if (synthesis === undefined) return [];
  const rec = asRecord(synthesis);
  if (rec === undefined) return assignedLine("evidence_synthesis", synthesis);
  const lines = [...assignedLine("evidence_synthesis.confirmed_component_count", rec.confirmed_component_count), ...assignedLine("evidence_synthesis.candidate_unknown_component_count", rec.candidate_unknown_component_count)];
  const iq = asRecord(rec.identity_quotient);
  if (iq !== undefined) {
    const range = Array.isArray(iq.observed_count_range) ? iq.observed_count_range : [];
    const keys = Array.isArray(iq.witnessed) ? iq.witnessed.flatMap((w) => { const wr = asRecord(w); return typeof wr?.key === "string" ? [wr.key] : []; }) : [];
    const weekdayRecurrence = iq.sort === "recurrence_slot" && keys.some((k) => /^[1-7]$/u.test(k) || k.includes("weekday:"));
    const distinctPart = weekdayRecurrence && range[0] !== undefined ? ` distinct_count=${String(range[0])}` : "";
    const rangePart = isOpenPartial
      ? `verified_min=${String(range[0] ?? "")} (open_subset)`
      : `range=[${String(range[0] ?? "")}, ${String(range[1] ?? "")}]`;
    const weekdayNums = iq.sort === "recurrence_slot"
      ? [...new Set(keys.flatMap((k) => {
        const m = /^([1-7])$/u.exec(k) ?? /weekday:([1-7])/u.exec(k);
        return m !== null ? [m[1]!] : [];
      }))].sort()
      : [];
    const weekdayNames = weekdayNums.map((n) => ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][Number(n) - 1]!).join(", ");
    const weekdaysPart = weekdayNums.length > 0 ? ` distinct_weekdays=[${weekdayNames}] (verified_weekday_min=${String(weekdayNums.length)})` : "";
    if (weekdayNums.length > 0) lines.push(`evidence_synthesis.distinct_weekdays=[${weekdayNames}] (verified_weekday_count=${String(weekdayNums.length)})`);
    lines.push(`evidence_synthesis.identity_quotient: sort=${String(iq.sort ?? "")} ${rangePart}${distinctPart} witnessed=[${keys.join(", ")}]${weekdaysPart}`);
  }
  const isRecurrenceSlot = iq?.sort === "recurrence_slot";
  for (const [label, arr, forceChat] of [["confirmed_components", rec.confirmed_components, false], ["candidate_components", rec.candidate_components, true]] as const) {
    if (!Array.isArray(arr) || arr.length === 0) continue;
    const records = arr.flatMap((item) => { const r = asRecord(item); return r ? [r] : []; });
    const ordered = isRecurrenceSlot && !forceChat
      ? [...records].sort((a, b) => Number(asRecord(b.resolved_interval) !== undefined) - Number(asRecord(a.resolved_interval) !== undefined))
      : records;
    const seen = new Set<string>(), uniqueLines: string[] = [];
    for (const r of ordered) {
      const keyStr = String(r.canonical_key ?? r.component_id ?? "");
      const dedupKey = isRecurrenceSlot && !forceChat && keyStr.length > 0
        ? keyStr
        : `${keyStr}\u0000${String(r.representative_quote ?? "").trim()}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      uniqueLines.push(formatComponentLine(r, forceChat));
      if (uniqueLines.length >= (forceChat ? 12 : 20)) break;
    }
    if (uniqueLines.length > 0) lines.push(`evidence_synthesis.${label}:`, ...uniqueLines);
  }
  const rj = asRecord(rec.relational_join);
  if (rj !== undefined) appendRelationalJoinLines(rj, lines);
  if (Array.isArray(rec.extensive_sums) && rec.extensive_sums.length > 0) {
    lines.push("evidence_synthesis.extensive_sums:");
    for (const rawSum of rec.extensive_sums) {
      const s = asRecord(rawSum); if (!s) continue;
      const terms = Array.isArray(s.terms) ? s.terms.flatMap((t) => { const tr = asRecord(t); return tr ? [`${String(tr.canonical_key ?? tr.component_id ?? "")}=${String(tr.value ?? "")}`] : []; }).join(", ") : "";
      lines.push(`  - ${String(s.unit ?? "")}${typeof s.state_key === "string" ? ` (${s.state_key})` : ""}: total=${String(s.total ?? "null")} bounds=[${String(s.lower_bound ?? "")}, ${String(s.upper_bound ?? "")}]${terms.length > 0 ? ` terms=[${terms}]` : ""}`);
    }
  }
  if (typeof rec.numeric_component_sum === "number") lines.push(`evidence_synthesis.numeric_component_sum=${rec.numeric_component_sum}`);
  if (Array.isArray(rec.numeric_component_terms) && rec.numeric_component_terms.length > 0) {
    const terms = rec.numeric_component_terms.flatMap((t) => { const tr = asRecord(t); return tr ? [`${String(tr.canonical_key ?? "")}=${String(tr.value ?? "")}`] : []; }).join(", ");
    if (terms.length > 0) lines.push(`evidence_synthesis.numeric_component_terms=[${terms}]`);
  }
  if (!isRecurrenceSlot && Array.isArray(rec.chronological_timeline) && rec.chronological_timeline.length > 0) {
    const hasExp = rec.chronological_timeline.some((raw) => asRecord(asRecord(raw)?.resolved_interval) !== undefined);
    const datedCnt = Array.isArray(rec.confirmed_components) ? rec.confirmed_components.filter((raw) => typeof asRecord(raw)?.effective_iso === "string" && (asRecord(raw)!.effective_iso as string).length > 0).length : 0;
    if (hasExp || datedCnt >= 2) {
      lines.push("evidence_synthesis.chronological_timeline:");
      for (const rawItem of rec.chronological_timeline.slice(0, 24)) {
        const item = asRecord(rawItem); if (!item) continue;
        const when = formatIsoWithUtcWeekday(typeof item.effective_iso === "string" ? item.effective_iso : undefined) ?? "undated";
        lines.push(`  - [${asRecord(item.resolved_interval) ? `event_date=${when}` : `chat_recorded=${when}`} | speaker=${typeof item.speaker === "string" && item.speaker.length > 0 ? item.speaker : "unknown"} | key=${String(item.canonical_key ?? item.component_id ?? "")} | qual=${String(item.qualification ?? "unknown")}]: "${String(item.representative_quote ?? "")}"`);
      }
    }
  }
  if (Array.isArray(rec.consecutive_date_deltas) && rec.consecutive_date_deltas.length > 0) {
    lines.push("evidence_synthesis.consecutive_date_deltas:");
    for (const rawDelta of rec.consecutive_date_deltas) {
      const d = asRecord(rawDelta); if (!d) continue;
      lines.push(`  - ${String(d.earlier_key ?? "")} (${typeof d.earlier_date === "string" ? (formatIsoWithUtcWeekday(d.earlier_date) ?? d.earlier_date) : ""}) -> ${String(d.later_key ?? "")} (${typeof d.later_date === "string" ? (formatIsoWithUtcWeekday(d.later_date) ?? d.later_date) : ""}): ${String(d.exact_days ?? "")} days`);
    }
  }
  if (typeof rec.span_days_earliest_to_latest === "number" && Number.isFinite(rec.span_days_earliest_to_latest)) lines.push(`evidence_synthesis.span_days_earliest_to_latest=${rec.span_days_earliest_to_latest}`);
  if (Array.isArray(rec.intensive_state_resolutions) && rec.intensive_state_resolutions.length > 0) {
    lines.push("evidence_synthesis.intensive_state_resolutions:");
    for (const rawRes of rec.intensive_state_resolutions) {
      const r = asRecord(rawRes); if (!r) continue;
      const when = formatIsoWithUtcWeekday(typeof r.effective_iso === "string" ? r.effective_iso : undefined) ?? "undated";
      const alts = Array.isArray(r.maximal_alternatives) && r.maximal_alternatives.length > 1
        ? r.maximal_alternatives.flatMap((a) => {
          const ar = asRecord(a);
          return ar && typeof ar.value === "string" ? [`${ar.value}(${String(ar.qualification ?? "unknown")})`] : [];
        }).join(", ")
        : "";
      lines.push(`  - ${String(r.state_key ?? "")}=${String(r.value ?? "")}${typeof r.unit === "string" && r.unit.length > 0 ? ` ${r.unit}` : ""} (${String(r.status ?? "")}, ${when})${alts.length > 0 ? ` | alternatives=[${alts}]` : ""}: "${String(r.representative_quote ?? "")}"`);
    }
  }
  const latest = asRecord(rec.latest_active_component);
  if (latest !== undefined) {
    const when = formatIsoWithUtcWeekday(typeof latest.effective_iso === "string" ? latest.effective_iso : undefined) ?? "undated";
    lines.push(`evidence_synthesis.latest_active_component=[${when} | speaker=${typeof latest.speaker === "string" && latest.speaker.length > 0 ? latest.speaker : "unknown"} | key=${String(latest.canonical_key ?? latest.component_id ?? "")}]: "${String(latest.representative_quote ?? "")}"`);
  }
  if (Array.isArray(rec.disqualified_mentions) && rec.disqualified_mentions.length > 0) {
    lines.push("evidence_synthesis.disqualified_mentions:");
    for (const rawItem of rec.disqualified_mentions.slice(0, 10)) {
      const item = asRecord(rawItem); if (!item) continue;
      lines.push(`  - [disqualified: ${String(item.reason ?? "")} | speaker=${typeof item.speaker === "string" && item.speaker.length > 0 ? item.speaker : "unknown"}]: "${String(item.verbatim_quote ?? "")}"`);
    }
  }
  if (lines.length === 0) {
    const { abstention_guard: _omitted, ...rest } = rec;
    return Object.keys(rest).length === 0 ? [] : assignedLine("evidence_synthesis", rest);
  }
  return boundSynthesisLines(lines, MAX_EVIDENCE_SYNTHESIS_CHARS);
}

function renderCalculation(calculation: QaPublicCalculationDisclosure | undefined): string {
  if (calculation === undefined) return "";
  const u = calculation.unresolved, ob = calculation.observed_count_bounds, ab = calculation.task_answer_bounds;
  const isOpenPartial = calculation.scope_status === "open" && calculation.semantic_status !== "certified_complete";
  const syn = asRecord(calculation.evidence_synthesis);
  const zeroQualifying = syn?.confirmed_component_count === 0 && Array.isArray(syn.disqualified_mentions) && syn.disqualified_mentions.length > 0;
  const lines = [
    ...(isOpenPartial
      ? [zeroQualifying
        ? "scope=open_partial: zero qualifying components in verified subset (disqualified mentions below failed subject/scope checks — verify speaker/holder strictly)"
        : "scope=open_partial: verified subset — combine with any additional qualifying facts directly attested in Memories below"] : []),
    ...assignedLine("scope_status", calculation.scope_status), ...assignedLine("semantic_status", calculation.semantic_status),
    ...assignedLine("execution_status", calculation.execution_status), ...assignedLine("execution_stop_reason", calculation.execution_stop_reason),
    ...assignedLine("conditional_on_extraction", calculation.conditional_on_extraction), ...assignedLine("has_informative_bound", calculation.has_informative_bound),
    ...(ob === undefined ? [] : [...assignedLine("observed_count_bounds.min", ob.min), ...(isOpenPartial ? [] : [...assignedLine("observed_count_bounds.max", ob.max), ...assignedLine("observed_count_bounds.bound_status", ob.bound_status), ...assignedLine("observed_count_bounds.feasible_counts", ob.feasible_counts)])]),
    ...(ab === undefined ? [] : [...assignedLine("task_answer_bounds.min", ab.min), ...assignedLine("task_answer_bounds.max", ab.max), ...assignedLine("task_answer_bounds.singleton_answer", ab.singleton_answer)]),
    ...renderEvidenceSynthesis(calculation.evidence_synthesis, isOpenPartial),
    ...(u === undefined ? [] : [...assignedLine("unresolved.dropped_or_stale_observation_ids", u.dropped_or_stale_observation_ids), ...assignedLine("unresolved.unopened_directory_labels", u.unopened_directory_labels), ...assignedLine("unresolved.recoverable_observation_ids", u.recoverable_observation_ids), ...assignedLine("unresolved.rejected_observation_proposals", u.rejected_observation_proposals), ...(Array.isArray(u.operand_gaps) && u.operand_gaps.length > 0 ? [`unresolved.operand_gap_count=${u.operand_gaps.length}`] : [])])
  ];
  return lines.length === 0 ? "" : `[Public calculation]\n${lines.join("\n")}`;
}

function renderMemberIndex(memberIndex: readonly QaMemberIndexLine[]): string {
  if (memberIndex.length === 0) return "";
  const deliveriesByLabel = new Map<string, Set<string | undefined>>();
  for (const { label, deliveryId } of memberIndex) {
    if (label === undefined) continue;
    const deliveries = deliveriesByLabel.get(label) ?? new Set();
    deliveries.add(deliveryId);
    deliveriesByLabel.set(label, deliveries);
  }
  return `[Member Index]\n${memberIndex.map((item, idx) => {
    const formatted = typeof item.date === "string" && item.date.length > 0 ? formatIsoWithUtcWeekday(item.date) : undefined;
    const ambiguous = item.label !== undefined && (deliveriesByLabel.get(item.label)?.size ?? 0) > 1;
    const source = ambiguous && item.deliveryId !== undefined ? ` | delivery=${item.deliveryId}` : "";
    return `[${item.label ?? `M${idx + 1}`}${source}${formatted ? ` | recorded=${formatted}` : ""}] ${item.line}`;
  }).join("\n")}`;
}

function renderPinnedExcerpts(lines: readonly string[]): string {
  if (lines.length === 0) return "";
  const body = boundSynthesisLines(lines.slice(0, 48), 6_470).join("\n");
  return body.length === 0 ? "" : `[Pinned Verbatim Excerpts]\n${body}`;
}

function appendSection(base: string, section: string): string {
  return section.length === 0 ? base : base.length > 0 ? `${base}\n\n${section}` : section;
}

function filterPinnedExcerptsForExposures(pinnedExcerpts: readonly string[], nonEmpty: readonly QaDeliveredCandidate[], exposures: readonly QaContextExposure[]): string[] {
  return pinnedExcerpts.filter((line) => {
    const m = /^(?:-\s*)?\[Memory\s+(\d+)\b/u.exec(line);
    if (m === null) return true;
    const idx = Number(m[1]) - 1;
    if (idx < 0 || idx >= exposures.length) return false;
    const exp = exposures[idx]!;
    if (exp.includedContentChars <= 0) return false;
    if (exp.includedContentChars < exp.contentChars) {
      const openQ = line.indexOf('"', Math.max(0, line.indexOf("]"))), closeQ = line.lastIndexOf('"');
      if (openQ >= 0 && closeQ > openQ) {
        const snippet = line.slice(openQ + 1, closeQ).replace(/^\.{3}|(?:\.{3})$/gu, "").replace(/\s+/gu, " ").trim();
        if (snippet.length > 0 && !nonEmpty[idx]!.content.slice(0, exp.includedContentChars).replace(/\s+/gu, " ").includes(snippet)) return false;
      }
    }
    return true;
  });
}

/** Record the exact selected content exposed after applying the prompt cap and proof-verified calculation filtering. */
export function buildQaAnswerContextReceipt(delivered: readonly QaDeliveredCandidate[], extras: QaAnswerContextExtras = {}) {
  const cap = extras.maxChars !== undefined && extras.maxChars > 0 ? Math.min(contextCap(), Math.floor(extras.maxChars)) : contextCap();
  const questionDayMs = parseUtcCalendarDayMs(extras.questionDate);
  const nonEmpty = delivered.filter((item) => item.content.length > 0);
  const pinAtTop = cap >= 8_000;
  const rawPinnedSection = renderPinnedExcerpts(extras.pinnedExcerpts ?? []), memberSection = renderMemberIndex(extras.memberIndex ?? []);
  const rawPinnedOverhead = rawPinnedSection.length > 0 ? rawPinnedSection.length + 2 : 0;
  const memberOverhead = memberSection.length > 0 ? memberSection.length + 2 : 0;
  const baseSuffixLen = (() => { const s = appendSection(rawPinnedSection, memberSection); return s.length > 0 ? s.length + 2 : 0; })();
  const bundle = getCalculationProofBundle(extras.calculation);
  let activeCalc = extras.calculation;

  for (let pass = 0; ; pass += 1) {
    let prefixSection = renderCalculation(activeCalc);
    if (prefixSection.length > cap) { activeCalc = undefined; prefixSection = ""; }
    const prefixLen = prefixSection.length > 0 ? prefixSection.length + 2 : 0;
    const topProvisionalLen = prefixLen + (pinAtTop ? rawPinnedOverhead : 0);
    const reservedOverhead = topProvisionalLen + (bundle !== undefined && activeCalc !== undefined ? 0 : (pinAtTop ? memberOverhead : baseSuffixLen));
    const passageBudget = pinAtTop ? Math.max(2_000, cap - reservedOverhead) : Math.max(0, cap - reservedOverhead);
    const { text, exposures, contentStarts, clipped: passagesClipped } = stitchPassages(nonEmpty, Math.min(passageBudget, Math.max(0, cap - topProvisionalLen)), questionDayMs);
    const clampExposures = (bound: number, offset: number) => exposures.map((exp, idx) => {
      const actualIncluded = clampHighSurrogateBoundary(nonEmpty[idx]!.content, Math.max(0, Math.min(exp.includedContentChars, bound - (offset + contentStarts[idx]!))), "floor");
      return actualIncluded === exp.includedContentChars ? exp : { ...exp, includedContentChars: actualIncluded };
    });
    const validPinnedExcerpts = filterPinnedExcerptsForExposures(extras.pinnedExcerpts ?? [], nonEmpty, clampExposures(cap, topProvisionalLen));
    const pinnedSection = renderPinnedExcerpts(validPinnedExcerpts);
    const topSection = pinAtTop ? appendSection(prefixSection, pinnedSection) : prefixSection;
    const topLen = topSection.length > 0 ? topSection.length + 2 : 0;
    const suffixSection = pinAtTop ? memberSection : appendSection(pinnedSection, memberSection);
    const combined = appendSection(appendSection(topSection, text), suffixSection);
    const safeCap = clampHighSurrogateBoundary(combined, cap, "floor");
    const context = combined.slice(0, safeCap);
    const actualExposures = clampExposures(safeCap, topLen);
    const clipped = passagesClipped || combined.length > safeCap || actualExposures.some((e) => e.includedContentChars < e.contentChars);
    const calculationDisclosed = prefixSection.length > 0 && context.length >= prefixSection.length && context.startsWith("[Public calculation]");
    if (bundle === undefined || activeCalc === undefined) return { context, exposures: actualExposures, clipped, calculationDisclosed };
    const nextCalc = verifyAndFilterCalculationForVisibleBytes(activeCalc, bundle, collectVisibleIntervalsFromExposures(nonEmpty, actualExposures));
    if (renderCalculation(nextCalc) === prefixSection) return { context, exposures: actualExposures, clipped, calculationDisclosed };
    activeCalc = pass >= 3 ? undefined : nextCalc;
  }
}

export function buildQaAnswerContext(delivered: readonly QaDeliveredCandidate[]): string {
  return buildQaAnswerContextReceipt(delivered).context;
}

export function formatPublicRecallContext(delivered: readonly QaPublicPassage[], extras: QaAnswerContextExtras = {}) {
  const receipt = buildQaAnswerContextReceipt(normalizePublicQaPassages(delivered), extras);
  return { context: receipt.context, contextChars: receipt.context.length, clipped: receipt.clipped };
}

function readMemberIndex(value: unknown, fallbackDeliveryId: unknown): QaMemberIndexLine[] | undefined {
  const lines = Array.isArray(value) ? value.flatMap((item) => {
    const r = asRecord(item);
    const deliveryId = typeof r?.delivery_id === "string" && r.delivery_id.length > 0 ? r.delivery_id : fallbackDeliveryId;
    return r !== undefined && typeof r.line === "string"
      ? [{ line: r.line, ...(typeof r.label === "string" && r.label.length > 0 ? { label: r.label } : {}),
        ...(typeof deliveryId === "string" && deliveryId.length > 0 ? { deliveryId } : {}),
        ...(r.date === null || typeof r.date === "string" ? { date: r.date } : {}) }] : [];
  }) : [];
  return lines.length === 0 ? undefined : lines;
}

/** Pull optional public member_index and task_delivery_receipt fields from a recall response. */
export function publicRecallReaderExtras(recallResult: unknown): QaAnswerContextExtras {
  const record = asRecord(recallResult);
  if (record === undefined) return {};
  const rawReceipt = readReaderTaskReceipt(record);
  const calculation = attachReceiptProofBundle(readPublicCalculationDisclosure(rawReceipt), rawReceipt);
  const memberIndex = readMemberIndex(record.member_index ?? record.directory, record.delivery_id);
  return { ...(memberIndex === undefined ? {} : { memberIndex }), ...(calculation === undefined ? {} : { calculation }) };
}
