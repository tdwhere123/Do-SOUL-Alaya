import type {
  GroundedObservation, HostSpanCatalog, PackCandidatePassage, PhysicalByteInterval, SourceExposureDescriptor
} from "@do-soul/alaya-protocol";
import { isUtf8Boundary } from "../../memory/evidence-create/source-span-views.js";
import {
  computeVersionedIntervalUnionBytes, inferDefaultWorkspaceId, mergeVersionedPhysicalIntervals, versionedPinKey
} from "./physical-interval-coverage.js";

export type CompletePackWithBudgetSlackInput = Readonly<{
  selected: readonly PackCandidatePassage[];
  candidates: readonly PackCandidatePassage[];
  exposures: readonly SourceExposureDescriptor[];
  catalogs: readonly HostSpanCatalog[];
  observations?: readonly GroundedObservation[];
  page1_count?: number;
  primary_candidate_ids?: ReadonlySet<string>;
  max_slots: number;
  max_source_bytes: number;
  max_window_bytes?: number;
  min_prefix_slack_bytes?: number;
  min_prefix_span_bytes?: number;
  fit_pack?: (pack: readonly PackCandidatePassage[]) => boolean;
}>;

export type CompletePackWithBudgetSlackResult = Readonly<{
  selected: readonly PackCandidatePassage[];
  total_slots: number;
  total_interval_union_bytes: number;
  widened_candidate_ids: readonly string[];
  prepended_prefix_candidate_ids: readonly string[];
  added_exposure_candidate_ids: readonly string[];
}>;

export type SubjectMatchDecision = "true" | "false" | "unknown";

export type ResolveDeterministicSubjectMatchInput = Readonly<{
  declared_subject_match: SubjectMatchDecision;
  asked_subject?: string;
  holder_name?: string;
  turn_attribution?: Readonly<{ speaker?: string; host_role?: string }>;
  exposure_text: string;
}>;

const GENERIC_SPEAKER_LABELS = new Set(["user", "assistant", "system", "unknown"]);
const NON_SPACED_SCRIPT_RE = /[\p{Unified_Ideograph}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

/** Note 6.1: monotonically completes selected pack P* -> S >= P* within slot, byte, and fit_pack budgets. */
export function completePackWithBudgetSlack(input: CompletePackWithBudgetSlackInput): CompletePackWithBudgetSlackResult {
  const defaultWs = inferDefaultWorkspaceId(input.observations ?? []);
  const fits = (pack: readonly PackCandidatePassage[]): boolean =>
    pack.length <= input.max_slots &&
    computeVersionedIntervalUnionBytes(pack, defaultWs) <= input.max_source_bytes &&
    (input.fit_pack === undefined || input.fit_pack(pack));
  const stage1 = widenCroppedSelectedItems(input, defaultWs, fits);
  const stage2 = fillUnselectedExposureSlack(input, stage1.pack, defaultWs, fits);
  return {
    selected: stage2.pack,
    total_slots: stage2.pack.length,
    total_interval_union_bytes: computeVersionedIntervalUnionBytes(stage2.pack, defaultWs),
    widened_candidate_ids: stage1.widenedIds,
    prepended_prefix_candidate_ids: stage1.prependedIds,
    added_exposure_candidate_ids: stage2.addedIds
  };
}

/** Language-agnostic NFKC + Unicode token guard separating turn speakers/holders from asked_subject. */
export function resolveDeterministicSubjectMatch(input: ResolveDeterministicSubjectMatchInput): SubjectMatchDecision {
  if (input.declared_subject_match === "false") return "false";
  const askedTokens = tokenizeUnicodeWords(input.asked_subject ?? "");
  if (askedTokens.length === 0 || askedTokens.every((t) => t === "caller")) return input.declared_subject_match;
  if (input.holder_name !== undefined) {
    const holderTokens = tokenizeUnicodeWords(input.holder_name).filter((t) => t !== "caller" && t !== "unknown");
    if (holderTokens.length > 0 && !tokensOverlap(holderTokens, askedTokens)) return "false";
  }
  const speakerRaw = input.turn_attribution?.speaker;
  if (speakerRaw !== undefined) {
    const concreteSpeakerTokens = tokenizeUnicodeWords(speakerRaw).filter((t) => !GENERIC_SPEAKER_LABELS.has(t));
    if (concreteSpeakerTokens.length > 0 && !tokensOverlap(concreteSpeakerTokens, askedTokens)) {
      const bodyTokens = tokenizeUnicodeWords(stripLeadingSpeakerHeaders(input.exposure_text, concreteSpeakerTokens));
      if (!askedTokens.some((at) => tokenAppearsInBody(at, bodyTokens))) return "false";
    }
  }
  return input.declared_subject_match;
}

function widenCroppedSelectedItems(
  input: CompletePackWithBudgetSlackInput, defaultWs: string, fits: (pack: readonly PackCandidatePassage[]) => boolean
): Readonly<{ pack: PackCandidatePassage[]; widenedIds: string[]; prependedIds: string[] }> {
  const pack = [...input.selected], widenedIds: string[] = [], prependedIds: string[] = [];
  const baseBytes = computeVersionedIntervalUnionBytes(pack, defaultWs);
  const tasks: Array<{ idx: number; exp: SourceExposureDescriptor; firstStart: number; deltaBytes: number }> = [];
  for (let idx = 0; idx < pack.length; idx += 1) {
    const item = pack[idx]!, exp = matchExposure(item, input.exposures);
    if (exp === undefined) continue;
    const merged = mergeSamePinIntervals(item.intervals, exp);
    if (merged.length === 1 && merged[0]!.start_byte <= exp.start_byte && merged[0]!.end_byte >= exp.end_byte) continue;
    const deltaBytes = computeVersionedIntervalUnionBytes(replacePackItem(pack, idx, { ...item, intervals: [fullExposureInterval(exp)] }), defaultWs) - baseBytes;
    tasks.push({ idx, exp, firstStart: merged[0]!.start_byte, deltaBytes });
  }
  tasks.sort((a, b) => a.deltaBytes - b.deltaBytes || a.idx - b.idx);
  for (const task of tasks) {
    let item = pack[task.idx]!;
    const fullCandidate: PackCandidatePassage = { ...item, intervals: [fullExposureInterval(task.exp)] };
    if (fits(replacePackItem(pack, task.idx, fullCandidate))) {
      pack[task.idx] = fullCandidate;
      widenedIds.push(item.candidate_id);
      continue;
    }
    const widened = widenToObservationWitnesses(item, task.exp, input.observations ?? [],
      (candidate) => fits(replacePackItem(pack, task.idx, candidate)));
    if (widened !== item) {
      pack[task.idx] = item = widened;
      widenedIds.push(item.candidate_id);
    }
    const firstStart = Math.min(task.firstStart, ...item.intervals.map((iv) => iv.start_byte));
    if (firstStart <= task.exp.start_byte) continue;
    const prefixEnd = selectOpeningPrefixEnd(task.exp, matchCatalog(input.catalogs, task.exp), firstStart, input.min_prefix_span_bytes, input.max_window_bytes);
    if (prefixEnd === undefined) continue;
    const prefixedCandidate: PackCandidatePassage = { ...item, intervals: mergeSamePinIntervals([fullExposureInterval(task.exp, prefixEnd), ...item.intervals], task.exp) };
    if (prefixedCandidate.intervals.length <= 64 && fits(replacePackItem(pack, task.idx, prefixedCandidate))) {
      pack[task.idx] = prefixedCandidate;
      prependedIds.push(item.candidate_id);
    }
  }
  return { pack, widenedIds, prependedIds };
}

function widenToObservationWitnesses(
  item: PackCandidatePassage, exp: SourceExposureDescriptor, observations: readonly GroundedObservation[],
  fits: (candidate: PackCandidatePassage) => boolean
): PackCandidatePassage {
  let widened = { ...item, intervals: mergeSamePinIntervals(item.intervals, exp) };
  let changed = false;
  const pin = versionedPinKey(exp);
  for (const obs of observations) {
    if (!isQualifyingOnExposurePin(obs, exp)) continue;
    const spans = [...obs.supporting_spans,
      ...(obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.time_span] : [])];
    if (spans.some((span) => versionedPinKey(span, exp.workspace_id) !== pin ||
      span.abs_start < exp.start_byte || span.abs_end > exp.end_byte)) continue;
    const missing = spans.filter((span) => !widened.intervals.some((iv) => iv.start_byte <= span.abs_start && span.abs_end <= iv.end_byte));
    if (missing.length === 0) continue;
    const intervals = mergeSamePinIntervals([...widened.intervals, ...missing.map((span) => ({
      ...fullExposureInterval(exp, span.abs_end), start_byte: span.abs_start
    }))], exp);
    const candidate = { ...item, intervals };
    if (intervals.length <= 64 && fits(candidate)) {
      widened = candidate;
      changed = true;
    }
  }
  return changed ? widened : item;
}

function fillUnselectedExposureSlack(
  input: CompletePackWithBudgetSlackInput, initialPack: readonly PackCandidatePassage[], defaultWs: string, fits: (pack: readonly PackCandidatePassage[]) => boolean
): Readonly<{ pack: PackCandidatePassage[]; addedIds: string[] }> {
  const pack = [...initialPack], addedIds: string[] = [];
  if (pack.length >= input.max_slots) return { pack, addedIds };
  const usedRoots = new Set(pack.map((c) => c.root_id)), usedCandidateIds = new Set(pack.map((c) => c.candidate_id)), seenPins = new Set<string>();
  const page1Count = input.page1_count ?? input.exposures.length;
  const tier1: Array<{ exp: SourceExposureDescriptor; idx: number }> = [], tier2: Array<{ exp: SourceExposureDescriptor; idx: number }> = [], tier3: Array<{ exp: SourceExposureDescriptor; idx: number }> = [];
  for (let idx = 0; idx < input.exposures.length; idx += 1) {
    const exp = input.exposures[idx]!, pin = `${exp.root_id}\0${exp.source_version}\0${exp.content_digest}`;
    if (usedRoots.has(exp.root_id) || seenPins.has(pin)) continue;
    seenPins.add(pin);
    if (overlapsQualifyingObservation(exp, input.observations ?? [])) {
      tier1.push({ exp, idx });
      continue;
    }
    const primary = input.primary_candidate_ids === undefined ? idx < page1Count
      : input.primary_candidate_ids.has(findTemplateCandidate(exp, input.candidates, usedCandidateIds)?.candidate_id
        ?? exp.delivery_slot?.label ?? `slack_${exp.root_id}_${idx}`);
    (primary ? tier3 : tier2).push({ exp, idx });
  }
  for (const { exp, idx } of [...tier1, ...tier2, ...tier3]) {
    if (pack.length >= input.max_slots) break;
    if (usedRoots.has(exp.root_id)) continue;
    const tpl = findTemplateCandidate(exp, input.candidates, usedCandidateIds);
    const candidateId = allocateUniqueCandidateId(tpl?.candidate_id ?? exp.delivery_slot?.label ?? `slack_${exp.root_id}_${idx}`, usedCandidateIds);
    const label = tpl?.label ?? exp.delivery_slot?.label;
    const baseCandidate: PackCandidatePassage = {
      candidate_id: candidateId, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest,
      ...(label === undefined ? {} : { label }), intervals: [fullExposureInterval(exp)],
      ...(tpl?.framing_bytes === undefined ? {} : { framing_bytes: tpl.framing_bytes }),
      unlocked_component_ids: tpl?.unlocked_component_ids ?? [], obligation_ids: tpl?.obligation_ids ?? [],
      access_position: tpl?.access_position ?? (input.candidates.length + idx)
    };
    const chosen = fits([...pack, baseCandidate]) ? baseCandidate : buildPrefixSlackCandidate(input, pack, baseCandidate, exp, defaultWs, fits);
    if (chosen !== undefined) {
      pack.push(chosen);
      usedRoots.add(exp.root_id);
      usedCandidateIds.add(candidateId);
      addedIds.push(candidateId);
    }
  }
  return { pack, addedIds };
}

function buildPrefixSlackCandidate(
  input: CompletePackWithBudgetSlackInput, pack: readonly PackCandidatePassage[], baseCandidate: PackCandidatePassage,
  exp: SourceExposureDescriptor, defaultWs: string, fits: (pack: readonly PackCandidatePassage[]) => boolean
): PackCandidatePassage | undefined {
  const framing = baseCandidate.framing_bytes ?? 0, remainingSlack = input.max_source_bytes - computeVersionedIntervalUnionBytes(pack, defaultWs);
  if (remainingSlack <= framing || (input.min_prefix_slack_bytes !== undefined && remainingSlack < input.min_prefix_slack_bytes)) return undefined;
  const maxBytes = Math.min(remainingSlack - framing, input.max_window_bytes ?? remainingSlack - framing), minBytes = input.min_prefix_span_bytes ?? 1;
  if (maxBytes < minBytes) return undefined;
  const expBytes = Buffer.from(exp.text, "utf8"), catalog = matchCatalog(input.catalogs, exp);
  const candidateEnds = catalog !== undefined
    ? [...new Set(catalog.spans.map((s) => s.abs_end - exp.start_byte))].filter((len) => len >= minBytes && len <= maxBytes && len < expBytes.length && isUtf8Boundary(expBytes, len)).sort((a, b) => b - a)
    : [largestUtf8PrefixLength(expBytes, maxBytes)].filter((len) => len >= minBytes && len < expBytes.length);
  for (const len of candidateEnds) {
    const candidate: PackCandidatePassage = { ...baseCandidate, intervals: [fullExposureInterval(exp, exp.start_byte + len)] };
    if (fits([...pack, candidate])) return candidate;
  }
  return undefined;
}

function selectOpeningPrefixEnd(
  exp: SourceExposureDescriptor, catalog: HostSpanCatalog | undefined, firstStart: number, minPrefixSpanBytes?: number, maxWindowBytes?: number
): number | undefined {
  if (catalog === undefined) return undefined;
  const subSpans = catalog.spans.filter((s) => s.kind !== "exposure" && s.abs_start >= exp.start_byte && s.abs_end < exp.end_byte);
  const earliestStart = subSpans.reduce((min, s) => Math.min(min, s.abs_start), Number.POSITIVE_INFINITY);
  if (subSpans.length === 0 || earliestStart >= firstStart) return undefined;
  const opening = subSpans.filter((s) => s.abs_start === earliestStart), minBytes = minPrefixSpanBytes ?? 1, maxBytes = maxWindowBytes ?? Number.POSITIVE_INFINITY;
  const kindRank = (kind: string): number => (kind === "line" ? 0 : kind === "sentence" ? 1 : 2);
  const preferred = opening.filter((s) => s.abs_end - exp.start_byte >= minBytes && s.abs_end - exp.start_byte <= maxBytes)
    .sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || b.abs_end - a.abs_end)[0];
  if (preferred !== undefined) return preferred.abs_end;
  const fallback = subSpans.filter((s) => s.abs_end - exp.start_byte >= minBytes && s.abs_end - exp.start_byte <= maxBytes && s.abs_start < firstStart)
    .sort((a, b) => (a.abs_end - exp.start_byte) - (b.abs_end - exp.start_byte))[0] ?? opening.sort((a, b) => a.abs_end - b.abs_end)[0];
  return fallback !== undefined && fallback.abs_end - exp.start_byte <= maxBytes ? fallback.abs_end : undefined;
}

function matchExposure(candidate: PackCandidatePassage, exposures: readonly SourceExposureDescriptor[]): SourceExposureDescriptor | undefined {
  const matching = exposures.filter((exp) => containsCandidateIntervals(exp, candidate));
  if (matching.length <= 1) return matching[0];
  const labeled = matching.filter((exp) => exp.delivery_slot?.label !== undefined && (candidate.label === exp.delivery_slot.label || candidate.candidate_id === exp.delivery_slot.label));
  return labeled.length === 1 ? labeled[0] : matching[0];
}

function matchCatalog(catalogs: readonly HostSpanCatalog[], exp: SourceExposureDescriptor): HostSpanCatalog | undefined {
  return catalogs.find((c) => c.exposure.workspace_id === exp.workspace_id && c.exposure.root_id === exp.root_id &&
    c.exposure.source_version === exp.source_version && c.exposure.content_digest === exp.content_digest && c.exposure.start_byte === exp.start_byte && c.exposure.end_byte === exp.end_byte);
}

function findTemplateCandidate(exp: SourceExposureDescriptor, candidates: readonly PackCandidatePassage[], usedIds: ReadonlySet<string>): PackCandidatePassage | undefined {
  return candidates.find((c) => !usedIds.has(c.candidate_id) && containsCandidateIntervals(exp, c));
}

function containsCandidateIntervals(exp: SourceExposureDescriptor, candidate: PackCandidatePassage): boolean {
  const pin = versionedPinKey(exp);
  return versionedPinKey(candidate, exp.workspace_id) === pin && candidate.intervals.every((iv) =>
    versionedPinKey(iv, exp.workspace_id) === pin && exp.start_byte <= iv.start_byte && iv.end_byte <= exp.end_byte);
}

function overlapsQualifyingObservation(exp: SourceExposureDescriptor, observations: readonly GroundedObservation[]): boolean {
  return observations.some((obs) => {
    if (!isQualifyingOnExposurePin(obs, exp)) return false;
    return [obs.mention_span, ...obs.supporting_spans, ...(obs.temporal_reading.kind === "interval" ? [obs.temporal_reading.time_span] : [])]
      .some((s) => Math.max(exp.start_byte, s.abs_start) < Math.min(exp.end_byte, s.abs_end));
  });
}

function isQualifyingOnExposurePin(obs: GroundedObservation, exp: SourceExposureDescriptor): boolean {
  return obs.subject_match !== "false" && obs.category_match !== "false" && versionedPinKey(obs) === versionedPinKey(exp);
}

function fullExposureInterval(exp: SourceExposureDescriptor, endByte = exp.end_byte): PhysicalByteInterval {
  return { workspace_id: exp.workspace_id, root_id: exp.root_id, source_version: exp.source_version, content_digest: exp.content_digest, start_byte: exp.start_byte, end_byte: endByte };
}

function mergeSamePinIntervals(intervals: readonly PhysicalByteInterval[], exp: SourceExposureDescriptor): PhysicalByteInterval[] {
  return [...mergeVersionedPhysicalIntervals(intervals, exp.workspace_id).values()].flat().sort((a, b) => a.start_byte - b.start_byte || a.end_byte - b.end_byte)
    .map((r) => ({ ...fullExposureInterval(exp), start_byte: r.start_byte, end_byte: r.end_byte }));
}

function replacePackItem(pack: readonly PackCandidatePassage[], idx: number, next: PackCandidatePassage): PackCandidatePassage[] {
  const copy = [...pack];
  copy[idx] = next;
  return copy;
}

function allocateUniqueCandidateId(preferred: string, usedIds: ReadonlySet<string>): string {
  let id = preferred;
  while (usedIds.has(id)) id = `${id}_`;
  return id;
}

function largestUtf8PrefixLength(bytes: Buffer, maxLen: number): number {
  let len = Math.min(bytes.length, maxLen);
  while (len > 0 && !isUtf8Boundary(bytes, len)) len -= 1;
  return len;
}

function tokenizeUnicodeWords(value: string): string[] {
  return value.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

function singleTokensMatch(left: string, right: string): boolean {
  if (left === right) return true;
  if (NON_SPACED_SCRIPT_RE.test(left) || NON_SPACED_SCRIPT_RE.test(right)) {
    return left.includes(right) || right.includes(left);
  }
  return false;
}

function tokensOverlap(left: readonly string[], right: readonly string[]): boolean {
  return left.some((l) => right.some((r) => singleTokensMatch(l, r)));
}

function stripLeadingSpeakerHeaders(text: string, concreteSpeakerTokens: readonly string[]): string {
  let current = text.normalize("NFKC").toLowerCase();
  for (let pass = 0; pass < 2; pass += 1) {
    const match = /^\s*([^:\n]{1,64}):\s*/u.exec(current);
    if (match === null) break;
    const prefixTokens = tokenizeUnicodeWords(match[1]!);
    if (prefixTokens.length === 0) break;
    if (!prefixTokens.every((pt) => GENERIC_SPEAKER_LABELS.has(pt) || concreteSpeakerTokens.some((st) => singleTokensMatch(pt, st)))) break;
    current = current.slice(match[0].length);
  }
  return current;
}

function tokenAppearsInBody(askedToken: string, bodyTokens: readonly string[]): boolean {
  return NON_SPACED_SCRIPT_RE.test(askedToken) ? bodyTokens.some((bt) => bt.includes(askedToken)) : bodyTokens.some((bt) => bt === askedToken);
}
