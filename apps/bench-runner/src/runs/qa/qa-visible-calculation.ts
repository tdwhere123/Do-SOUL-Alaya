import { isSpanPhysicallyCovered, mergeVersionedPhysicalIntervals, versionedPinKey } from "@do-soul/alaya-core";
import {
  normalizeObservationInstantToUtc, PhysicalByteIntervalSchema, ScopeInventoryPinSchema,
  type PhysicalByteInterval, type ScopeInventoryPin
} from "@do-soul/alaya-protocol";
import type { QaDeliveredCandidate, QaVerbatimSourceSegment } from "./qa-harness.js";

const UTC_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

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
export interface QaContentKeptRange { readonly origStart: number; readonly origEnd: number; readonly newStart: number }
interface EdgePinEntry { readonly spans: readonly PhysicalByteInterval[]; readonly leftObservationId?: string; readonly rightObservationId?: string }
export interface QaCalculationProofBundle {
  readonly workspaceId?: string; readonly scopeStatus?: string; readonly selectedRoots: readonly string[];
  readonly recoverableObservationIds: readonly string[]; readonly recoverableEdgeIds: readonly string[];
  readonly hasOperandPins: boolean; readonly hasEdgePins: boolean; readonly hasScopeInventoryPins: boolean;
  readonly operandPins: ReadonlyMap<string, readonly PhysicalByteInterval[]>;
  readonly edgePins: ReadonlyMap<string, readonly EdgePinEntry[]>;
  readonly guardSourceSpans: readonly PhysicalByteInterval[];
  readonly scopeInventoryPins: readonly ScopeInventoryPin[];
}

const CALC_PROOF_BUNDLES = new WeakMap<QaPublicCalculationDisclosure, QaCalculationProofBundle>();
const asRecord = (v: unknown): Record<string, unknown> | undefined => v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const optStr = (r: Record<string, unknown>, k: string): string | undefined => typeof r[k] === "string" ? (r[k] as string) : undefined;
const optBool = (r: Record<string, unknown>, k: string): boolean | undefined => typeof r[k] === "boolean" ? (r[k] as boolean) : undefined;
const optNum = (r: Record<string, unknown>, k: string): number | undefined => typeof r[k] === "number" && Number.isFinite(r[k]) ? (r[k] as number) : undefined;
const optStrList = (v: unknown): readonly string[] | undefined => Array.isArray(v) && v.every((i) => typeof i === "string") ? v : undefined;
const optNumList = (v: unknown): readonly number[] | undefined => Array.isArray(v) && v.every((i) => typeof i === "number" && Number.isFinite(i)) ? v : undefined;

export function formatIsoWithUtcWeekday(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const utc = normalizeObservationInstantToUtc(trimmed);
  if (utc === undefined) return raw;
  const d = utc.slice(0, 10);
  const weekday = UTC_WEEKDAYS[new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10))).getUTCDay()];
  return weekday === undefined ? raw : `${raw} (${d} ${weekday})`;
}

/** Adjusts a UTF-16 code-unit index so slicing never splits a surrogate pair. */
export function clampHighSurrogateBoundary(text: string, index: number, direction: "floor" | "ceil"): number {
  if (index <= 0) return 0;
  if (index >= text.length) return text.length;
  const prev = text.charCodeAt(index - 1), curr = text.charCodeAt(index);
  return prev >= 0xd800 && prev <= 0xdbff && curr >= 0xdc00 && curr <= 0xdfff ? (direction === "floor" ? index - 1 : index + 1) : index;
}

export function projectSegmentsThroughContentEdit(
  origContent: string, origSegments: readonly QaVerbatimSourceSegment[] | undefined, keptRanges: readonly QaContentKeptRange[]
): QaVerbatimSourceSegment[] | undefined {
  if (!origSegments?.length) return undefined;
  const out: QaVerbatimSourceSegment[] = [];
  for (const range of keptRanges) {
    if (range.origEnd <= range.origStart) continue;
    for (const seg of origSegments) {
      const ovStart = Math.max(seg.char_start, range.origStart), ovEnd = Math.min(seg.char_end, range.origEnd);
      if (ovStart >= ovEnd) continue;
      const startDelta = ovStart > seg.char_start ? Buffer.byteLength(origContent.slice(seg.char_start, ovStart), "utf8") : 0;
      const sliceBytes = Buffer.byteLength(origContent.slice(ovStart, ovEnd), "utf8");
      out.push({
        ...(seg.workspace_id === undefined ? {} : { workspace_id: seg.workspace_id }),
        root_id: seg.root_id, source_version: seg.source_version, content_digest: seg.content_digest,
        char_start: range.newStart + (ovStart - range.origStart), char_end: range.newStart + (ovEnd - range.origStart),
        start_byte: seg.start_byte + startDelta, end_byte: seg.start_byte + startDelta + sliceBytes
      });
    }
  }
  return out;
}

export function projectCandidateSlice(cand: QaDeliveredCandidate, start: number, end: number): QaDeliveredCandidate {
  const s = clampHighSurrogateBoundary(cand.content, start, "ceil"), e = clampHighSurrogateBoundary(cand.content, end, "floor");
  if (s === 0 && e === cand.content.length) return cand;
  const sourceSegments = projectSegmentsThroughContentEdit(cand.content, cand.sourceSegments, [{ origStart: s, origEnd: e, newStart: 0 }]);
  return { ...cand, content: cand.content.slice(s, e), ...(sourceSegments === undefined ? {} : { sourceSegments }) };
}

export function compactTextWithSegments(cand: QaDeliveredCandidate, headChars: number, tailChars: number, sep = "\n[...]\n"): QaDeliveredCandidate {
  const headEnd = clampHighSurrogateBoundary(cand.content, headChars, "floor");
  const tailStart = clampHighSurrogateBoundary(cand.content, Math.max(headEnd, cand.content.length - tailChars), "ceil");
  if (headEnd >= tailStart) return cand;
  const sourceSegments = projectSegmentsThroughContentEdit(cand.content, cand.sourceSegments, [
    { origStart: 0, origEnd: headEnd, newStart: 0 },
    { origStart: tailStart, origEnd: cand.content.length, newStart: headEnd + sep.length }
  ]);
  return { ...cand, content: `${cand.content.slice(0, headEnd)}${sep}${cand.content.slice(tailStart)}`, ...(sourceSegments === undefined ? {} : { sourceSegments }) };
}

export function areSourceSegmentsPhysicallySubsumed(
  shorter: QaDeliveredCandidate,
  longer: QaDeliveredCandidate,
  shorterPinKey: string | undefined,
  longerPinKey: string | undefined,
  workspaceId = ""
): boolean {
  if (!shorter.sourceSegments?.length) return true;
  if (shorterPinKey === undefined || shorterPinKey !== longerPinKey || !longer.sourceSegments?.length) return false;
  const mergedLonger = mergeVersionedPhysicalIntervals(
    longer.sourceSegments.map((seg) => ({
      ...(seg.workspace_id === undefined ? {} : { workspace_id: seg.workspace_id }),
      root_id: seg.root_id,
      source_version: seg.source_version,
      content_digest: seg.content_digest,
      start_byte: seg.start_byte,
      end_byte: seg.end_byte
    })),
    workspaceId
  );
  return shorter.sourceSegments.every((seg) =>
    isSpanPhysicallyCovered({ ...seg, abs_start: seg.start_byte, abs_end: seg.end_byte }, mergedLonger, workspaceId)
  );
}

function byteSpanToCharRange(content: string, seg: QaVerbatimSourceSegment, reqStart: number, reqEnd: number): { readonly start: number; readonly end: number } | undefined {
  const ovStart = Math.max(seg.start_byte, reqStart), ovEnd = Math.min(seg.end_byte, reqEnd);
  if (ovStart >= ovEnd) return undefined;
  let bytePos = seg.start_byte, charStart: number | undefined, charEnd: number | undefined;
  for (let i = seg.char_start; i < seg.char_end;) {
    const w = content.codePointAt(i)! > 0xffff ? 2 : 1, bLen = Buffer.byteLength(content.slice(i, i + w), "utf8");
    if (charStart === undefined && bytePos + bLen > ovStart) charStart = i;
    bytePos += bLen;
    if (bytePos >= ovEnd) { charEnd = i + w; break; }
    i += w;
  }
  return charStart !== undefined && charEnd !== undefined && charEnd > charStart ? { start: charStart, end: charEnd } : undefined;
}

export function extractProtectedProofCharRanges(
  cand: QaDeliveredCandidate, proofPins: readonly PhysicalByteInterval[], workspaceId = ""
): Array<{ readonly start: number; readonly end: number }> {
  if (!cand.sourceSegments?.length || proofPins.length === 0) return [];
  const raw: Array<{ start: number; end: number }> = [];
  for (const seg of cand.sourceSegments) {
    const segKey = versionedPinKey(seg, workspaceId);
    for (const pin of proofPins) {
      if (versionedPinKey(pin, workspaceId) !== segKey) continue;
      const hit = byteSpanToCharRange(cand.content, seg, pin.start_byte, pin.end_byte);
      if (hit !== undefined) raw.push(hit);
    }
  }
  if (raw.length <= 1) return raw;
  raw.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [{ ...raw[0]! }];
  for (const cur of raw.slice(1)) {
    const last = merged[merged.length - 1]!;
    if (cur.start <= last.end) last.end = Math.max(last.end, cur.end);
    else merged.push({ ...cur });
  }
  return merged;
}

export function candidateCoversProofPin(
  cand: QaDeliveredCandidate, mergedProofPins: ReturnType<typeof mergeVersionedPhysicalIntervals>, workspaceId = ""
): boolean {
  return Boolean(cand.sourceSegments?.some((seg) =>
    mergedProofPins.get(versionedPinKey(seg, workspaceId))?.some((r: { readonly start_byte: number; readonly end_byte: number }) => seg.start_byte < r.end_byte && seg.end_byte > r.start_byte)
  ));
}

export function boundWitnessCandidatePreservingProofSpans(
  cand: QaDeliveredCandidate, capForCand: number, proofPins: readonly PhysicalByteInterval[], workspaceId = ""
): QaDeliveredCandidate {
  const ranges = extractProtectedProofCharRanges(cand, proofPins, workspaceId);
  if (cand.content.length <= capForCand) return cand;
  if (ranges.length === 0 || ranges[ranges.length - 1]!.end <= capForCand) return projectCandidateSlice(cand, 0, capForCand);
  const sep = "\n[...]\n", reqSum = ranges.reduce((s, r) => s + (r.end - r.start), 0);
  const padEach = Math.floor(Math.max(0, capForCand - reqSum - (ranges.length - 1) * sep.length - ranges.length * 2) / (ranges.length * 2));
  const kept: QaContentKeptRange[] = [];
  let newPos = 0;
  for (const r of ranges) {
    const origStart = clampHighSurrogateBoundary(cand.content, Math.max(0, r.start - padEach), "floor");
    const origEnd = clampHighSurrogateBoundary(cand.content, Math.min(cand.content.length, r.end + padEach), "ceil");
    if (kept.length > 0 && origStart <= kept[kept.length - 1]!.origEnd + sep.length) {
      const prev = kept[kept.length - 1]!, nextEnd = Math.max(prev.origEnd, origEnd);
      kept[kept.length - 1] = { origStart: prev.origStart, origEnd: nextEnd, newStart: prev.newStart };
      newPos = prev.newStart + (nextEnd - prev.origStart);
    } else {
      if (kept.length > 0) newPos += sep.length;
      kept.push({ origStart, origEnd, newStart: newPos });
      newPos += origEnd - origStart;
    }
  }
  const sourceSegments = projectSegmentsThroughContentEdit(cand.content, cand.sourceSegments, kept);
  return { ...cand, content: kept.map((k) => cand.content.slice(k.origStart, k.origEnd)).join(sep), ...(sourceSegments === undefined ? {} : { sourceSegments }) };
}

export function collectVisibleIntervalsFromExposures(
  nonEmpty: readonly QaDeliveredCandidate[], exposures: readonly { readonly includedContentChars: number }[]
): PhysicalByteInterval[] {
  const intervals: PhysicalByteInterval[] = [];
  for (let i = 0; i < nonEmpty.length && i < exposures.length; i += 1) {
    const cand = nonEmpty[i]!, included = exposures[i]!.includedContentChars;
    if (included <= 0 || !cand.sourceSegments?.length) continue;
    for (const seg of cand.sourceSegments) {
      if (seg.char_start >= included) continue;
      const ovEnd = clampHighSurrogateBoundary(cand.content, Math.min(seg.char_end, included), "floor");
      if (ovEnd <= seg.char_start) continue;
      const bytes = Buffer.byteLength(cand.content.slice(seg.char_start, ovEnd), "utf8");
      if (bytes > 0) intervals.push({ ...(seg.workspace_id === undefined ? {} : { workspace_id: seg.workspace_id }), root_id: seg.root_id, source_version: seg.source_version, content_digest: seg.content_digest, start_byte: seg.start_byte, end_byte: seg.start_byte + bytes });
    }
  }
  return intervals;
}

function parseGuardWitnessSpans(rawGuards: unknown): PhysicalByteInterval[] {
  const spans: PhysicalByteInterval[] = [];
  for (const rawGuard of Array.isArray(rawGuards) ? rawGuards : []) {
    const prov = asRecord(asRecord(rawGuard)?.provenance);
    if (prov?.kind !== "source_witness" || !Array.isArray(prov.supporting_spans)) continue;
    for (const rawSpan of prov.supporting_spans) {
      const s = asRecord(rawSpan);
      if (s === undefined) continue;
      const parsed = PhysicalByteIntervalSchema.safeParse({
        ...(typeof s.workspace_id === "string" ? { workspace_id: s.workspace_id } : {}),
        root_id: s.root_id, source_version: s.source_version, content_digest: s.content_digest, start_byte: s.abs_start, end_byte: s.abs_end
      });
      if (parsed.success) spans.push(parsed.data);
    }
  }
  return spans;
}

function buildProofBundleFromReceipt(receipt: Record<string, unknown>): QaCalculationProofBundle {
  const operandPins = new Map<string, PhysicalByteInterval[]>(), edgePins = new Map<string, EdgePinEntry[]>();
  const parseSpans = (raw: unknown): PhysicalByteInterval[] => (Array.isArray(raw) ? raw : []).flatMap((s) => {
    const p = PhysicalByteIntervalSchema.safeParse(s); return p.success ? [p.data] : [];
  });
  const hasOperandPins = Array.isArray(receipt.operand_pins), hasEdgePins = Array.isArray(receipt.edge_pins);
  const hasScopeInventoryPins = Array.isArray(receipt.scope_inventory_pins);
  const scopeInventoryPins: ScopeInventoryPin[] = hasScopeInventoryPins
    ? (receipt.scope_inventory_pins as unknown[]).flatMap((rawPin) => {
        const parsed = ScopeInventoryPinSchema.safeParse(rawPin);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  for (const rawEntry of hasOperandPins ? (receipt.operand_pins as unknown[]) : []) {
    const e = asRecord(rawEntry);
    if (typeof e?.observation_id === "string") operandPins.set(e.observation_id, parseSpans(e.spans));
  }
  for (const rawEntry of hasEdgePins ? (receipt.edge_pins as unknown[]) : []) {
    const e = asRecord(rawEntry);
    if (typeof e?.edge_id !== "string") continue;
    const list = edgePins.get(e.edge_id) ?? [];
    list.push({ spans: parseSpans(e.spans), ...(typeof e.left_observation_id === "string" ? { leftObservationId: e.left_observation_id } : {}), ...(typeof e.right_observation_id === "string" ? { rightObservationId: e.right_observation_id } : {}) });
    edgePins.set(e.edge_id, list);
  }
  return {
    ...(typeof receipt.workspace_id === "string" ? { workspaceId: receipt.workspace_id } : {}),
    ...(typeof receipt.scope_status === "string" ? { scopeStatus: receipt.scope_status } : {}),
    selectedRoots: optStrList(receipt.selected_roots) ?? [], recoverableObservationIds: optStrList(receipt.recoverable_observation_ids) ?? [],
    recoverableEdgeIds: optStrList(receipt.recoverable_edge_ids) ?? [], hasOperandPins, hasEdgePins, hasScopeInventoryPins,
    operandPins, edgePins, guardSourceSpans: parseGuardWitnessSpans(receipt.guard_conditions), scopeInventoryPins
  };
}

export const getCalculationProofBundle = (calc: QaPublicCalculationDisclosure | undefined): QaCalculationProofBundle | undefined =>
  calc === undefined ? undefined : CALC_PROOF_BUNDLES.get(calc);
export function readReaderTaskReceipt(response: unknown): Record<string, unknown> | undefined {
  const record = asRecord(response);
  return asRecord(record?.task_delivery_receipt) ?? asRecord(asRecord(record?.execution_receipt)?.task_delivery_receipt);
}
export function readCalculationProofBundle(raw: unknown): QaCalculationProofBundle | undefined {
  const receipt = asRecord(raw);
  return receipt === undefined ? undefined : buildProofBundleFromReceipt(receipt);
}
const scopeInventoryInterval = (pin: ScopeInventoryPin): PhysicalByteInterval => ({
  workspace_id: pin.workspace_id, root_id: pin.root_id, source_version: pin.source_version, content_digest: pin.content_digest,
  start_byte: 0, end_byte: pin.byte_length
});
export const operandProofPins = (bundle: QaCalculationProofBundle): PhysicalByteInterval[] =>
  bundle.recoverableObservationIds.flatMap((id) => bundle.operandPins.get(id) ?? []);
export function calculationProofPins(bundle: QaCalculationProofBundle): PhysicalByteInterval[] {
  return [
    ...operandProofPins(bundle),
    ...bundle.recoverableEdgeIds.flatMap((id) => (bundle.edgePins.get(id) ?? []).flatMap((entry) => entry.spans)),
    ...bundle.guardSourceSpans,
    ...(bundle.scopeStatus === "exhausted_under_contract" ? bundle.scopeInventoryPins.filter((pin) => pin.byte_length > 0).map(scopeInventoryInterval) : [])
  ];
}
const hasLegacyMissingPins = (b: QaCalculationProofBundle): boolean =>
  (b.recoverableObservationIds.length > 0 && !b.hasOperandPins) || (b.recoverableEdgeIds.length > 0 && !b.hasEdgePins);

function readCountBounds(v: unknown): QaObservedCountBounds | undefined {
  const r = asRecord(v), min = r && optNum(r, "min"), max = r && optNum(r, "max");
  if (r === undefined || min === undefined || max === undefined) return undefined;
  const boundStatus = optStr(r, "bound_status"), feasible = optNumList(r.feasible_counts);
  return { min, max, ...(boundStatus === undefined ? {} : { bound_status: boundStatus }), ...(feasible === undefined ? {} : { feasible_counts: feasible }) };
}

function readAnswerBounds(v: unknown): QaTaskAnswerBounds | undefined {
  const r = asRecord(v), min = r && optNum(r, "min");
  const max = r === undefined ? undefined : r.max === "unbounded" ? "unbounded" : optNum(r, "max");
  return min === undefined || max === undefined ? undefined : { min, max, ...(r!.singleton_answer === undefined ? {} : { singleton_answer: r!.singleton_answer }) };
}

function readUnresolved(record: Record<string, unknown>): QaUnresolvedResiduals | undefined {
  const dropped = optStrList(record.dropped_or_stale_observation_ids), unopened = optStrList(record.unopened_directory_labels), recoverable = optStrList(record.recoverable_observation_ids);
  const rejected = Array.isArray(record.rejected_observation_proposals) && record.rejected_observation_proposals.length > 0 ? record.rejected_observation_proposals : undefined;
  const gaps = Array.isArray(record.unresolved_residuals) && record.unresolved_residuals.length > 0 ? record.unresolved_residuals : undefined;
  if (dropped === undefined && unopened === undefined && recoverable === undefined && gaps === undefined && rejected === undefined) return undefined;
  return { ...(dropped ? { dropped_or_stale_observation_ids: dropped } : {}), ...(unopened ? { unopened_directory_labels: unopened } : {}), ...(recoverable ? { recoverable_observation_ids: recoverable } : {}), ...(rejected ? { rejected_observation_proposals: rejected } : {}), ...(gaps ? { operand_gaps: gaps } : {}) };
}

/** Copy present public calculation/scope/residual fields; omit when none are attached. */
export function readPublicCalculationDisclosure(value: unknown): QaPublicCalculationDisclosure | undefined {
  const record = asRecord(value);
  if (record === undefined) return undefined;
  const scopeStatus = optStr(record, "scope_status"), semanticStatus = optStr(record, "semantic_status"), executionStatus = optStr(record, "execution_status");
  const stopReason = record.execution_stop_reason === null ? null : optStr(record, "execution_stop_reason");
  const conditionalOnExtraction = optBool(record, "conditional_on_extraction"), informative = optBool(record, "has_informative_bound");
  const observed = readCountBounds(record.observed_count_bounds), answers = readAnswerBounds(record.task_answer_bounds);
  const synthesis = asRecord(record.evidence_synthesis), unresolved = readUnresolved(record);
  const calculation: QaPublicCalculationDisclosure = {
    ...(scopeStatus === undefined ? {} : { scope_status: scopeStatus }), ...(semanticStatus === undefined ? {} : { semantic_status: semanticStatus }),
    ...(executionStatus === undefined ? {} : { execution_status: executionStatus }), ...(stopReason === undefined ? {} : { execution_stop_reason: stopReason }),
    ...(conditionalOnExtraction === undefined ? {} : { conditional_on_extraction: conditionalOnExtraction }), ...(informative === undefined ? {} : { has_informative_bound: informative }),
    ...(observed === undefined ? {} : { observed_count_bounds: observed }), ...(answers === undefined ? {} : { task_answer_bounds: answers }),
    ...(synthesis === undefined ? {} : { evidence_synthesis: synthesis }), ...(unresolved === undefined ? {} : { unresolved })
  };
  if (Object.keys(calculation).length === 0) return undefined;
  if (Array.isArray(record.operand_pins) || Array.isArray(record.edge_pins) || Array.isArray(record.guard_conditions) || Array.isArray(record.scope_inventory_pins) || typeof record.schema_version === "number") {
    CALC_PROOF_BUNDLES.set(calculation, buildProofBundleFromReceipt(record));
  }
  return calculation;
}

export function attachReceiptProofBundle(calc: QaPublicCalculationDisclosure | undefined, rawReceipt: unknown): QaPublicCalculationDisclosure | undefined {
  const receipt = asRecord(rawReceipt);
  if (calc === undefined || receipt === undefined) return calc;
  const bundle = CALC_PROOF_BUNDLES.get(calc) ?? buildProofBundleFromReceipt(receipt);
  if (hasLegacyMissingPins(bundle)) return undefined;
  CALC_PROOF_BUNDLES.set(calc, bundle);
  return calc;
}

function sanitizeOpenCalculation(base: QaPublicCalculationDisclosure, synRest: Record<string, unknown>): QaPublicCalculationDisclosure {
  // Core's open-scope positive threshold proof only depends on its checked operands.
  const openPositive = base.scope_status === "open" && base.semantic_status === "certified_complete" &&
    base.task_answer_bounds?.singleton_answer === "true" && base.task_answer_bounds.max === "unbounded";
  const { has_informative_bound, ...disclosure } = base;
  const sanitizeStates = (arr: unknown[]) => arr.map((item) => { const r = asRecord(item); return r?.status === "certified" ? { ...r, status: "unique_observed" } : item; });
  const sanitizeSums = (arr: unknown[]) => arr.map((item) => {
    const s = asRecord(item);
    return s !== undefined && (s.certified_complete === true || (s.total !== undefined && s.total !== null)) ? { ...s, total: null, certified_complete: false } : item;
  });
  const nextSyn = {
    ...synRest, ...(!openPositive && synRest.semantic_status === "certified_complete" ? { semantic_status: "partial_with_bounds" } : {}),
    ...(Array.isArray(synRest.intensive_state_resolutions) ? { intensive_state_resolutions: sanitizeStates(synRest.intensive_state_resolutions) } : {}),
    ...(Array.isArray(synRest.extensive_sums) ? { extensive_sums: sanitizeSums(synRest.extensive_sums) } : {})
  };
  return {
    ...disclosure, scope_status: "open",
    ...(!openPositive && base.semantic_status === "certified_complete" ? { semantic_status: "partial_with_bounds" } : {}),
    ...(base.task_answer_bounds === undefined || openPositive ? {} : { task_answer_bounds: { min: base.task_answer_bounds.min, max: "unbounded" as const } }),
    ...(has_informative_bound !== undefined && base.scope_status === "open" && (openPositive || base.task_answer_bounds?.max === "unbounded") ? { has_informative_bound } : {}),
    ...(base.evidence_synthesis === undefined && Object.keys(nextSyn).length === 0 ? {} : { evidence_synthesis: nextSyn })
  };
}

/** Exposes Core's verified calculation under closed scope, or payload-relative grounded synthesis under open scope. */
export function selectReaderCalculationDisclosure(recallResult: unknown): QaPublicCalculationDisclosure | undefined {
  const receipt = readReaderTaskReceipt(recallResult);
  const base = attachReceiptProofBundle(readPublicCalculationDisclosure(receipt), receipt);
  if (base === undefined) return undefined;
  const bundle = CALC_PROOF_BUNDLES.get(base);
  if (base.scope_status === "exhausted_under_contract") return base;
  if (base.scope_status !== "open") return undefined;
  const syn = asRecord(base.evidence_synthesis);
  if (!(syn?.has_any_non_disqualified_evidence === true || (Array.isArray(syn?.disqualified_mentions) && syn.disqualified_mentions.length > 0))) return undefined;
  const { abstention_guard: _omittedGuard, ...synRest } = syn!;
  const sanitized = sanitizeOpenCalculation(base, synRest);
  if (bundle !== undefined) CALC_PROOF_BUNDLES.set(sanitized, bundle);
  return sanitized;
}

function hasSurvivingSynthesisOrBounds(calc: QaPublicCalculationDisclosure): boolean {
  if (calc.observed_count_bounds !== undefined || calc.task_answer_bounds !== undefined) return true;
  const syn = asRecord(calc.evidence_synthesis);
  if (syn === undefined) return false;
  const ne = (v: unknown): boolean => Array.isArray(v) && v.length > 0;
  if ([syn.confirmed_components, syn.candidate_components, syn.chronological_timeline, syn.disqualified_mentions, syn.extensive_sums, syn.intensive_state_resolutions, syn.ordered_state_revisions, syn.consecutive_date_deltas, syn.numeric_component_terms].some(ne)) return true;
  if (syn.latest_active_component != null || syn.earliest_active_component != null || syn.identity_quotient != null || typeof syn.numeric_component_sum === "number" || typeof syn.span_days_earliest_to_latest === "number" || typeof syn.confirmed_component_count === "number" || typeof syn.candidate_unknown_component_count === "number") return true;
  const rj = asRecord(syn.relational_join);
  return rj !== undefined && (ne(rj.joined_bindings) || ne(rj.partial_bindings) || ne(rj.conditional_endpoint_alternatives) || rj.goal_pair_day_delta != null || rj.goal_pair_day_range != null);
}

function filterRelationalJoin(
  rj: Record<string, unknown>, syn: Record<string, unknown>, allGuardsOk: boolean, allEdgesOk: boolean, obsCovered: (id: string) => boolean
): unknown {
  if (!allGuardsOk || !allEdgesOk) return undefined;
  const obsByComp = new Map<string, readonly string[]>();
  for (const arr of [syn.confirmed_components, syn.candidate_components]) {
    for (const item of Array.isArray(arr) ? arr : []) {
      const r = asRecord(item), cid = typeof r?.component_id === "string" ? r.component_id : undefined;
      const oids = Array.isArray(r?.observation_ids) ? r.observation_ids.filter((x): x is string => typeof x === "string") : [];
      if (cid !== undefined && oids.length > 0) obsByComp.set(cid, oids);
    }
  }
  const compOk = (cid: unknown): boolean => typeof cid === "string" && (obsByComp.get(cid)?.every(obsCovered) ?? false);
  const sat = Array.isArray(rj.goal_satisfaction) ? rj.goal_satisfaction : [], partial = Array.isArray(rj.partial_bindings) ? rj.partial_bindings : [], alts = Array.isArray(rj.conditional_endpoint_alternatives) ? rj.conditional_endpoint_alternatives : [];
  const satOk = sat.every((g) => { const gr = asRecord(g); return gr?.status === "unwitnessed" || (Array.isArray(gr?.component_ids) && gr.component_ids.every(compOk)); });
  const partOk = partial.every((p) => compOk(asRecord(p)?.component_id));
  const coveredAlts = alts.filter((a) => {
    const ar = asRecord(a);
    return conditionalAlternativeCovered(ar, obsCovered);
  });
  const hasWitnessed = sat.some((g) => Array.isArray(asRecord(g)?.component_ids) && (asRecord(g)!.component_ids as unknown[]).length > 0) || partial.length > 0;
  const needsWitnessed = (Array.isArray(rj.joined_bindings) && rj.joined_bindings.length > 0) || rj.goal_pair_day_delta != null || rj.goal_pair_day_range != null;
  if (!satOk || !partOk || (needsWitnessed && !hasWitnessed)) return undefined;
  if (alts.length === 0) return rj;
  if (coveredAlts.length > 0) return { ...rj, conditional_endpoint_alternatives: coveredAlts };
  const { conditional_endpoint_alternatives: _droppedAlts, ...rjRest } = rj;
  return needsWitnessed || partial.length > 0 ? rjRest : undefined;
}

function conditionalAlternativeCovered(alternative: Record<string, unknown> | undefined, obsCovered: (id: string) => boolean): boolean {
  const endpoints = alternative?.endpoints;
  if (!Array.isArray(endpoints) || endpoints.length === 0) return false;
  return [endpoints, alternative?.guards, alternative?.premises].every((rows) => rows === undefined || (
    Array.isArray(rows) && rows.every((row) => {
      const id = asRecord(row)?.observation_id;
      return typeof id === "string" && obsCovered(id);
    })
  ));
}

export function verifyAndFilterCalculationForVisibleBytes(
  calculation: QaPublicCalculationDisclosure, bundle: QaCalculationProofBundle, visibleIntervals: readonly PhysicalByteInterval[]
): QaPublicCalculationDisclosure | undefined {
  if (hasLegacyMissingPins(bundle)) return undefined;
  const ws = bundle.workspaceId ?? "", merged = mergeVersionedPhysicalIntervals(visibleIntervals, ws);
  const spanOk = (s: PhysicalByteInterval): boolean => isSpanPhysicallyCovered({ ...s, abs_start: s.start_byte, abs_end: s.end_byte }, merged, ws);
  const obsCovered = (id: string): boolean => { const sp = bundle.operandPins.get(id); return sp !== undefined && sp.length > 0 && sp.every(spanOk); };
  const edgeCovered = (id: string): boolean => { const entries = bundle.edgePins.get(id); return entries !== undefined && entries.length > 0 && entries.every((e) => e.spans.every(spanOk)); };
  const allGuardsOk = bundle.guardSourceSpans.every(spanOk), allEdgesOk = bundle.recoverableEdgeIds.every(edgeCovered), allObsOk = bundle.recoverableObservationIds.every(obsCovered);
  const alternatives = asRecord(asRecord(calculation.evidence_synthesis)?.relational_join)?.conditional_endpoint_alternatives;
  const allAlternativesOk = !Array.isArray(alternatives) || alternatives.every((alternative) => conditionalAlternativeCovered(asRecord(alternative), obsCovered));
  const allGlobalOk = allGuardsOk && allEdgesOk && allObsOk && allAlternativesOk;
  const visibleRoots = new Set(visibleIntervals.map((span) => span.root_id));
  for (const pin of bundle.scopeInventoryPins) if (pin.byte_length === 0) visibleRoots.add(pin.root_id);
  const inventoryIntact = calculation.scope_status !== "exhausted_under_contract" || (
    bundle.hasScopeInventoryPins &&
    bundle.scopeInventoryPins.length > 0 &&
    bundle.scopeInventoryPins.every((pin) => pin.byte_length === 0 || spanOk(scopeInventoryInterval(pin)))
  );
  const closedIntact = allGlobalOk && inventoryIntact && bundle.selectedRoots.every((id) => visibleRoots.has(id));

  let next: QaPublicCalculationDisclosure = calculation;
  if (!allGlobalOk) {
    const uncoveredEdgeObs = new Set<string>();
    let anonymousUncoveredEdge = false;
    for (const edgeId of bundle.recoverableEdgeIds) {
      if (edgeCovered(edgeId)) continue;
      const entries = bundle.edgePins.get(edgeId) ?? [];
      if (entries.length === 0 || entries.some((e) => e.leftObservationId === undefined && e.rightObservationId === undefined)) anonymousUncoveredEdge = true;
      for (const e of entries) { if (e.leftObservationId) uncoveredEdgeObs.add(e.leftObservationId); if (e.rightObservationId) uncoveredEdgeObs.add(e.rightObservationId); }
    }
    const compOk = (raw: unknown): boolean => {
      const ids = Array.isArray(asRecord(raw)?.observation_ids) ? (asRecord(raw)!.observation_ids as unknown[]).filter((x): x is string => typeof x === "string") : [];
      return allGuardsOk && !anonymousUncoveredEdge && ids.length > 0 && ids.every((id) => obsCovered(id) && !uncoveredEdgeObs.has(id));
    };
    const syn = asRecord(calculation.evidence_synthesis);
    let nextSyn: Record<string, unknown> | undefined;
    if (syn !== undefined) {
      const confirmed = Array.isArray(syn.confirmed_components) ? syn.confirmed_components.filter(compOk) : [];
      const candidates = Array.isArray(syn.candidate_components) ? syn.candidate_components.filter(compOk) : [];
      const timeline = Array.isArray(syn.chronological_timeline) ? syn.chronological_timeline.filter(compOk) : [];
      const disqualified = Array.isArray(syn.disqualified_mentions) ? syn.disqualified_mentions.filter((d) => allGuardsOk && typeof asRecord(d)?.observation_id === "string" && obsCovered(asRecord(d)!.observation_id as string)) : [];
      const keepJoin = asRecord(syn.relational_join) ? filterRelationalJoin(asRecord(syn.relational_join)!, syn, allGuardsOk, allEdgesOk, obsCovered) : undefined;
      nextSyn = { ...(confirmed.length ? { confirmed_components: confirmed } : {}), ...(candidates.length ? { candidate_components: candidates } : {}), ...(timeline.length ? { chronological_timeline: timeline } : {}), ...(disqualified.length ? { disqualified_mentions: disqualified } : {}), ...(keepJoin !== undefined ? { relational_join: keepJoin } : {}) };
    }
    const unres = asRecord(calculation.unresolved);
    const nextUnres = unres !== undefined ? (() => {
      const rec = Array.isArray(unres.recoverable_observation_ids) ? unres.recoverable_observation_ids.filter((id): id is string => typeof id === "string") : [];
      const dropped = Array.isArray(unres.dropped_or_stale_observation_ids) ? unres.dropped_or_stale_observation_ids.filter((id): id is string => typeof id === "string") : [];
      return { ...unres, recoverable_observation_ids: rec.filter(obsCovered), dropped_or_stale_observation_ids: [...new Set([...dropped, ...rec.filter((id) => !obsCovered(id))])] };
    })() : undefined;
    const { observed_count_bounds: _ob, task_answer_bounds: _tb, evidence_synthesis: _es, has_informative_bound: _ib, semantic_status: _ss, ...rest } = calculation;
    next = { ...rest, ...(nextSyn !== undefined && Object.keys(nextSyn).length > 0 ? { evidence_synthesis: nextSyn } : {}), ...(nextUnres !== undefined ? { unresolved: nextUnres } : {}) };
  }
  if (next.scope_status === "exhausted_under_contract" && !closedIntact) {
    const { abstention_guard: _g, ...synRest } = asRecord(next.evidence_synthesis) ?? {};
    next = sanitizeOpenCalculation(next, synRest);
  }
  if (!hasSurvivingSynthesisOrBounds(next)) return undefined;
  CALC_PROOF_BUNDLES.set(next, bundle);
  return next;
}
