import { normalizeBindingValue, parsePinnedPublicSpanPin, sameStateRevisionDomain } from "@do-soul/alaya-core";
import {
  CallerDifferenceEdgeProposalSchema, CallerEqualityEdgeProposalSchema, CallerObservationProposalSchema, ObservationMeasureSchema,
  type CallerDifferenceEdgeProposal, type CallerEqualityEdgeProposal, type CallerObservationProposal,
  type ObservationIdentitySort, type ObservationMeasure
} from "@do-soul/alaya-protocol";
import { asPublicRecord } from "./qa-public-recall.js";
import type { CandidateSpanMenuEntry } from "./qa-span-menu.js";

const OBS_REF_RE = /^C\d{1,4}$/u;
const PRIOR_REF_RE = /^P(\d{1,4})$/u;
const PREMISE_VAR_KEY_RE = /^[a-z][a-z0-9_]{0,31}$/u;
const MAX_DIFFERENCE_PROPOSALS = 24;
const MAX_DIFFERENCE_CITATIONS = 4;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const NUMERIC_LITERAL_RE = /[-+]?(?:(?:\d+(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?/gu;
const UNSPACED_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WEEKDAY_TO_ISO: Readonly<Record<string, string>> = {
  monday: "1", mon: "1", "1": "1", tuesday: "2", tue: "2", tues: "2", "2": "2",
  wednesday: "3", wed: "3", "3": "3", thursday: "4", thu: "4", thur: "4", thurs: "4", "4": "4",
  friday: "5", fri: "5", "5": "5", saturday: "6", sat: "6", "6": "6", sunday: "7", sun: "7", "7": "7"
};

export type NumericSpanToken = Readonly<{ start: number; end: number; value: number }>;

export interface StagedProposal {
  readonly proposal: CallerObservationProposal;
  readonly rawSupersedesRef: string;
  readonly rawSameAsRef: string;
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

/** Language-agnostic normalization for canonical entity slugs, actors, and state keys (NFKC trim, lowercase, collapse separators to '-'). */
export function normalizeCanonicalEntitySlug(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const normalized = raw.normalize("NFKC").trim().toLowerCase();
  if (normalized.length === 0) return undefined;
  const collapsed = normalized
    .replace(/\p{C}+/gu, "")
    .replace(/(?:[\s\p{S}]|(?![_-])\p{P})+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  if (collapsed.length === 0 || !/[\p{L}\p{N}]/u.test(collapsed)) return undefined;
  const capped = collapsed.length <= 128 ? collapsed : collapsed.slice(0, 128).replace(/-+$/gu, "");
  return capped.length > 0 && /[\p{L}\p{N}]/u.test(capped) ? capped : undefined;
}

export function normalizeIsoWeekday(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(WEEKDAY_TO_ISO, key) ? WEEKDAY_TO_ISO[key] : undefined;
}

/** Validates an exact `YYYY-MM-DD` UTC calendar date. */
export function parseValidIsoDate(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!ISO_DATE_RE.test(trimmed)) return undefined;
  const y = Number(trimmed.slice(0, 4)), m = Number(trimmed.slice(5, 7)), d = Number(trimmed.slice(8, 10));
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? trimmed : undefined;
}

export function exactNumericMatch(tokVal: number, targetVal: number): boolean {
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

export function extractSpanNumericTokens(text: string): readonly NumericSpanToken[] {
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

function findUnSplitOccurrence(
  text: string,
  quote: string,
  numericSpans: readonly NumericSpanToken[],
  accept?: (pos: number, end: number) => boolean
): string | undefined {
  if (quote.length === 0) return undefined;
  let leftIdx = 0, rightIdx = 0;
  for (let pos = text.indexOf(quote); pos >= 0; pos = text.indexOf(quote, pos + 1)) {
    const end = pos + quote.length;
    while (leftIdx < numericSpans.length && numericSpans[leftIdx]!.end <= pos) leftIdx += 1;
    while (rightIdx < numericSpans.length && numericSpans[rightIdx]!.end <= end) rightIdx += 1;
    const splitsLeft = leftIdx < numericSpans.length && numericSpans[leftIdx]!.start < pos;
    const splitsRight = rightIdx < numericSpans.length && numericSpans[rightIdx]!.start < end;
    if (!splitsLeft && !splitsRight && (accept === undefined || accept(pos, end))) return quote;
  }
  return undefined;
}

export function findUnSplitSubstring(text: string, quote: string, numericSpans: readonly NumericSpanToken[]): string | undefined {
  return findUnSplitOccurrence(text, quote, numericSpans);
}

export function findMatchingNumericQuote(
  text: string,
  quote: string,
  numericSpans: readonly NumericSpanToken[],
  targetValue: number
): string | undefined {
  return findUnSplitOccurrence(text, quote, numericSpans, (pos, end) =>
    numericSpans.some((tok) => tok.start >= pos && tok.end <= end && exactNumericMatch(tok.value, targetValue))
  );
}

export function resolveTemporalInSlice(
  target: CandidateSpanMenuEntry, targetIdx: number, targetTokens: readonly NumericSpanToken[],
  rawTimeQuote: string, menu: readonly CandidateSpanMenuEntry[]
): Readonly<{ timeSpanId: string; callerTimeQuote: string }> | undefined {
  if (rawTimeQuote.length === 0) return undefined;
  if (rawTimeQuote !== target.text.trim()) {
    const direct = findUnSplitSubstring(target.text, rawTimeQuote, targetTokens);
    if (direct !== undefined) return { timeSpanId: target.spanId, callerTimeQuote: direct };
  }
  const pin = parsePinnedPublicSpanPin(target.spanId);
  if (pin === undefined) return undefined;
  const sameSliceOthers = menu
    .map((entry, idx) => ({ entry, dist: Math.abs(idx - targetIdx) }))
    .filter(({ entry, dist }) => dist > 0 && parsePinnedPublicSpanPin(entry.spanId) === pin)
    .sort((a, b) => a.dist - b.dist);
  for (const { entry } of sameSliceOthers) {
    if (rawTimeQuote === entry.text.trim()) continue;
    const matched = findUnSplitSubstring(entry.text, rawTimeQuote, extractSpanNumericTokens(entry.text));
    if (matched !== undefined) return { timeSpanId: entry.spanId, callerTimeQuote: matched };
  }
  return undefined;
}

export function parseObservationMeasure(raw: unknown): ObservationMeasure | undefined {
  const rec = asPublicRecord(raw);
  if (rec === undefined || rec.basis === "singular_instance") return undefined;
  const rawKey = typeof rec.state_key === "string" ? rec.state_key.trim() : "";
  const stateKey = rawKey.length > 0 ? rawKey : undefined;
  const parsed = ObservationMeasureSchema.safeParse({
    value: rec.value,
    unit: typeof rec.unit === "string" ? rec.unit.trim() : rec.unit,
    kind: rec.kind,
    ...(rec.basis === undefined ? {} : { basis: rec.basis }),
    ...(stateKey === undefined ? {} : { state_key: stateKey })
  });
  return parsed.success ? parsed.data : undefined;
}

export function isProduciblePremiseVarKey(key: string): boolean {
  return PREMISE_VAR_KEY_RE.test(key.trim().toLowerCase());
}

export function normalizePremiseVarKey(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const key = raw.trim().toLowerCase();
  return PREMISE_VAR_KEY_RE.test(key) ? key : undefined;
}

/** Normalizes a premise variable value using the typed producer for reserved keys (`weekday` -> ISO `"1".."7"`). */
export function normalizeBindingValueForKey(key: string, rawVal: unknown): string | undefined {
  if (key === "weekday") return normalizeIsoWeekday(rawVal);
  if (typeof rawVal !== "string") return undefined;
  const value = normalizeBindingValue(rawVal);
  return value.length > 0 && value.length <= 256 ? value : undefined;
}

export function buildSortAlignedBindings(
  identitySort: ObservationIdentitySort | undefined, slug: string | undefined, actor: string | undefined,
  weekday: string | undefined, recurrenceSlot: string | undefined, stateKey: string | undefined,
  customBindings: unknown, ownership: Readonly<{ holder: string | undefined; itemClass: string | undefined }>
): Pick<CallerObservationProposal, "bindings" | "binding_assertions"> {
  const bindings: Record<string, string> = {};
  if (identitySort?.kind === "event_instance") {
    if (slug !== undefined) bindings.event_instance = slug;
  } else if (identitySort?.kind === "recurrence_slot" && identitySort.projection === "activity_slot") {
    if (slug !== undefined) bindings.activity = slug;
    if (recurrenceSlot !== undefined) bindings.recurrence_slot = recurrenceSlot;
  } else if (slug !== undefined) {
    bindings.entity = slug;
  }
  if (actor !== undefined) bindings.actor = actor;
  if (ownership.holder !== undefined) bindings.holder = ownership.holder;
  if (ownership.itemClass !== undefined) bindings.item_class = ownership.itemClass;
  if (weekday !== undefined) bindings.weekday = weekday;
  if (stateKey !== undefined) bindings.state_key = stateKey;
  const values = new Map(Object.entries(bindings));
  const assertions = new Map<string, string>();
  for (const [rawKey, rawValue] of Object.entries(asPublicRecord(customBindings) ?? {})) {
    const key = normalizePremiseVarKey(rawKey);
    if (key === undefined) continue;
    const value = normalizeBindingValueForKey(key, rawValue);
    if (value === undefined) continue;
    const first = values.get(key);
    if (first === undefined) {
      // Keep up to 64 distinct keys visible to Core for per-row too_many_bindings (>16) and conflict reconciliation.
      if (values.size < 64) values.set(key, value);
    } else if (assertions.size < 64) {
      const previous = assertions.get(key);
      if (previous === undefined || normalizeBindingValue(previous) === normalizeBindingValue(first)) assertions.set(key, value);
    }
  }
  const entries = [...values];
  const assertionEntries = [...assertions];
  return {
    ...(entries.length ? { bindings: Object.fromEntries(entries) } : {}),
    ...(assertionEntries.length ? { binding_assertions: Object.fromEntries(assertionEntries) } : {})
  };
}

export const observationStateKey = (p: CallerObservationProposal): string | undefined => p.bindings?.state_key ?? p.measure?.state_key;

export function resolveAcyclicSupersessions(
  staged: readonly StagedProposal[], refIndices: ReadonlyMap<string, readonly number[]>, priorProposals?: readonly CallerObservationProposal[]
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
    const current = proposals[i]!;
    const priorMatch = PRIOR_REF_RE.exec(supRef);
    const priorTarget = priorMatch !== null ? priorProposals?.[Number(priorMatch[1]) - 1]
      : priorProposals?.find((p) => p.observation_id === supRef);
    if (priorTarget !== undefined) {
      if (!sameStateRevisionDomain(current, priorTarget)) continue;
      const updated = CallerObservationProposalSchema.safeParse({ ...proposals[i]!, supersedes_observation_id: `prior:${priorTarget.observation_id}` });
      if (updated.success) proposals[i] = updated.data;
      continue;
    }
    if (!OBS_REF_RE.test(supRef)) continue;
    const candidates = (refIndices.get(supRef) ?? []).filter((idx) => idx !== i && sameStateRevisionDomain(current, proposals[idx]!));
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

export function resolveWitnessedEqualityProposals(
  staged: readonly StagedProposal[], proposals: readonly CallerObservationProposal[],
  refIndices: ReadonlyMap<string, readonly number[]>, priorProposals?: readonly CallerObservationProposal[]
): CallerEqualityEdgeProposal[] {
  const edges: CallerEqualityEdgeProposal[] = [], seenPairs = new Set<string>();
  const pushEdge = (left: CallerObservationProposal, rightId: string, rightMentionSpanId: string): void => {
    if (left.observation_id === rightId) return;
    const pairKey = left.observation_id < rightId ? `${left.observation_id}\0${rightId}` : `${rightId}\0${left.observation_id}`;
    if (seenPairs.has(pairKey)) return;
    const leftPin = parsePinnedPublicSpanPin(left.mention_span_id);
    const sameSlice = leftPin !== undefined && leftPin === parsePinnedPublicSpanPin(rightMentionSpanId);
    const support = sameSlice
      ? left.mention_span_id === rightMentionSpanId ? [left.mention_span_id] : [left.mention_span_id, rightMentionSpanId]
      : undefined;
    const parsed = CallerEqualityEdgeProposalSchema.safeParse({
      edge_id: `eq-${edges.length + 1}`, left_observation_id: left.observation_id, right_observation_id: rightId,
      ...(support === undefined ? {} : { supporting_span_ids: support }), epistemic_status: "conditional_hypothesis"
    });
    if (parsed.success) { seenPairs.add(pairKey); edges.push(parsed.data); }
  };
  for (let i = 0; i < staged.length; i += 1) {
    const rawRef = staged[i]!.rawSameAsRef;
    if (rawRef.length === 0) continue;
    const priorMatch = PRIOR_REF_RE.exec(rawRef);
    const priorTarget = priorMatch !== null ? priorProposals?.[Number(priorMatch[1]) - 1] : undefined;
    if (priorTarget !== undefined) {
      pushEdge(proposals[i]!, `prior:${priorTarget.observation_id}`, priorTarget.mention_span_id);
      continue;
    }
    if (!OBS_REF_RE.test(rawRef)) continue;
    let candidates = (refIndices.get(rawRef) ?? []).filter((idx) => idx !== i);
    const sk = observationStateKey(proposals[i]!), ck = proposals[i]!.canonical_key;
    if (candidates.length > 1 && sk !== undefined) {
      const skMatched = candidates.filter((idx) => observationStateKey(proposals[idx]!) === sk);
      if (skMatched.length > 0) candidates = skMatched;
    }
    if (candidates.length > 1 && ck !== undefined) {
      const ckMatched = candidates.filter((idx) => proposals[idx]!.canonical_key === ck);
      if (ckMatched.length > 0) candidates = ckMatched;
    }
    if (candidates.length > 1) {
      const qualMatched = candidates.filter((idx) => proposals[idx]!.subject_match !== "false" && proposals[idx]!.category_match !== "false");
      if (qualMatched.length > 0) candidates = qualMatched;
    }
    if (candidates.length === 1) {
      const target = proposals[candidates[0]!]!;
      pushEdge(proposals[i]!, target.observation_id, target.mention_span_id);
    }
  }
  return edges;
}

/** Resolves explicit source citations and leaves the distinction conditional for Core admission. */
export function resolveWitnessedDifferenceProposals(
  rawList: unknown, proposals: readonly CallerObservationProposal[], refIndices: ReadonlyMap<string, readonly number[]>,
  menuByRef: ReadonlyMap<string, CandidateSpanMenuEntry>, priorProposals?: readonly CallerObservationProposal[]
): CallerDifferenceEdgeProposal[] {
  const resolveEndpoint = (ref: string): string | undefined => {
    const priorMatch = PRIOR_REF_RE.exec(ref);
    const indices = refIndices.get(ref);
    if (priorMatch === null && indices?.length !== 1) return undefined;
    const operand = priorMatch === null ? proposals[indices![0]!] : priorProposals?.[Number(priorMatch[1]) - 1];
    if (operand === undefined || parsePinnedPublicSpanPin(operand.mention_span_id) === undefined) return undefined;
    return priorMatch === null ? operand.observation_id : `prior:${operand.observation_id}`;
  };
  const edges: CallerDifferenceEdgeProposal[] = [];
  const seenPairs = new Set<string>();
  for (const raw of Array.isArray(rawList) ? rawList.slice(0, MAX_DIFFERENCE_PROPOSALS) : []) {
    const row = asPublicRecord(raw);
    if (typeof row?.left_ref !== "string" || typeof row.right_ref !== "string" || !Array.isArray(row.support) ||
        row.support.length === 0 || row.support.length > MAX_DIFFERENCE_CITATIONS) continue;
    const left = resolveEndpoint(row.left_ref.trim().toUpperCase());
    const right = resolveEndpoint(row.right_ref.trim().toUpperCase());
    if (left === undefined || right === undefined || left === right) continue;
    const pair = [left, right].sort().join("\0");
    if (seenPairs.has(pair)) continue;
    const spans = row.support.map((rawCitation) => {
      const citation = asPublicRecord(rawCitation);
      const source = typeof citation?.ref === "string" ? menuByRef.get(citation.ref.trim().toUpperCase()) : undefined;
      if (source === undefined || parsePinnedPublicSpanPin(source.spanId) === undefined || typeof citation?.quote !== "string") return undefined;
      const quote = findUnSplitSubstring(source.text, citation.quote.trim(), extractSpanNumericTokens(source.text));
      return quote === undefined ? undefined : source.spanId;
    });
    if (spans.some((span) => span === undefined)) continue;
    const parsed = CallerDifferenceEdgeProposalSchema.safeParse({
      edge_id: `diff-${edges.length + 1}`, left_observation_id: left, right_observation_id: right,
      supporting_span_ids: [...new Set(spans)], epistemic_status: "conditional_hypothesis"
    });
    if (!parsed.success) continue;
    seenPairs.add(pair);
    edges.push(parsed.data);
  }
  return edges;
}
